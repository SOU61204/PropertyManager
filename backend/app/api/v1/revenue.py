import calendar
from collections import defaultdict
from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.occupancy import Booking, RentPayment, Resident
from app.models.property import Property
from app.models.room import Room
from app.models.room_type import RoomType
from app.models.user import User
from app.schemas.revenue import (
    RevenueBreakdownItem,
    RevenueResponse,
    RevenueTrendPoint,
)

router = APIRouter(prefix="/properties/{property_id}/revenue", tags=["revenue"])
ZERO = Decimal("0.00")
UNATTRIBUTED_CATEGORY = "Unattributed (historical)"


def owned_property(property_id: UUID, db: Session, user: User) -> Property:
    property_record = db.get(Property, property_id)
    if property_record is None or property_record.owner_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Property not found")
    if property_record.property_type not in {"hotel", "pg", "apartment"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Unsupported property type")
    return property_record


def active_rooms_by_type(
    property_record: Property,
    db: Session,
) -> dict[UUID, list[tuple[Room, RoomType]]]:
    if not property_record.is_active:
        return {}
    rows = db.execute(
        select(Room, RoomType)
        .join(RoomType, RoomType.id == Room.room_type_id)
        .where(
            Room.property_id == property_record.id,
            Room.is_active.is_(True),
        )
        .order_by(RoomType.name, Room.identifier)
    )
    grouped: dict[UUID, list[tuple[Room, RoomType]]] = defaultdict(list)
    for room, room_type in rows:
        grouped[room_type.id].append((room, room_type))
    return grouped


def achievement(generated: Decimal, ideal: Decimal | None) -> Decimal | None:
    if ideal is None or ideal <= ZERO:
        return None
    return (generated * Decimal("100") / ideal).quantize(Decimal("0.01"))


def hotel_revenue(
    property_record: Property,
    db: Session,
    year: int,
    month: int,
) -> RevenueResponse:
    days_in_month = calendar.monthrange(year, month)[1]
    month_start = date(year, month, 1)
    next_month = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    rooms_by_type = active_rooms_by_type(property_record, db)
    room_type_names = dict(
        db.execute(
            select(RoomType.id, RoomType.name).where(
                RoomType.property_id == property_record.id,
            )
        ).all()
    )

    ideal_by_type: dict[UUID, Decimal | None] = {}
    missing_price_items: list[str] = []
    ideal_complete = True
    for room_type_id, room_rows in rooms_by_type.items():
        type_ideal = ZERO
        type_missing = False
        for room, room_type in room_rows:
            nightly_price = room.custom_price if room.custom_price is not None else room_type.default_price
            if nightly_price is None:
                type_missing = True
                ideal_complete = False
                missing_price_items.append(f"Room {room.identifier} ({room_type.name})")
            else:
                type_ideal += nightly_price * days_in_month
        ideal_by_type[room_type_id] = None if type_missing else type_ideal

    year_start = date(year, 1, 1)
    next_year = date(year + 1, 1, 1)
    booking_rows = db.execute(
        select(Booking.total_amount, Room.room_type_id, RoomType.name, Booking.check_out)
        .join(Room, Room.id == Booking.room_id)
        .join(RoomType, RoomType.id == Room.room_type_id)
        .where(
            Booking.property_id == property_record.id,
            Booking.status == "checked_out",
            Booking.check_out >= year_start,
            Booking.check_out < next_year,
        )
    )
    generated_by_type: dict[UUID, Decimal] = defaultdict(lambda: ZERO)
    trend_generated: dict[int, Decimal] = defaultdict(lambda: ZERO)
    generated = ZERO
    for amount, room_type_id, _room_type_name, check_out in booking_rows:
        trend_generated[check_out.month] += amount
        if check_out.month == month:
            generated += amount
            generated_by_type[room_type_id] += amount

    breakdown_by_id: dict[UUID, RevenueBreakdownItem] = {}
    for room_type_id, room_rows in rooms_by_type.items():
        room_type = room_rows[0][1]
        missing_rooms = sum(
            1 for room, item_type in room_rows
            if room.custom_price is None and item_type.default_price is None
        )
        breakdown_by_id[room_type_id] = RevenueBreakdownItem(
            category=room_type.name,
            category_id=room_type_id,
            generated_revenue=generated_by_type.pop(room_type_id, ZERO),
            ideal_revenue=ideal_by_type[room_type_id],
            active_rooms=len(room_rows),
            missing_rooms=missing_rooms,
        )
    for room_type_id, amount in generated_by_type.items():
        breakdown_by_id[room_type_id] = RevenueBreakdownItem(
            category=room_type_names.get(room_type_id, "Unknown room type"),
            category_id=room_type_id,
            generated_revenue=amount,
            ideal_revenue=None,
        )

    ideal = None if not ideal_complete else sum(
        (value or ZERO for value in ideal_by_type.values()),
        ZERO,
    )
    yearly_room_rates = [
        room.custom_price if room.custom_price is not None else room_type.default_price
        for room_rows in rooms_by_type.values()
        for room, room_type in room_rows
    ]
    trend = [
        RevenueTrendPoint(
            label=calendar.month_abbr[index],
            year=year,
            month=index,
            generated_revenue=trend_generated[index],
            ideal_revenue=None if any(rate is None for rate in yearly_room_rates) else sum(
                (rate * calendar.monthrange(year, index)[1] for rate in yearly_room_rates if rate is not None),
                ZERO,
            ),
        )
        for index in range(1, 13)
    ]
    return RevenueResponse(
        property_type="hotel",
        year=year,
        month=month,
        period_label=f"{calendar.month_name[month]} {year}",
        generated_revenue=generated,
        ideal_revenue=ideal,
        achievement_percentage=achievement(generated, ideal),
        ideal_revenue_complete=ideal_complete,
        missing_price_items=missing_price_items,
        generated_revenue_basis="Total booking amount for bookings checked out in this month; payment confirmation is not recorded separately.",
        breakdown=sorted(breakdown_by_id.values(), key=lambda item: item.category.casefold()),
        trend=trend,
    )


def pg_revenue(
    property_record: Property,
    db: Session,
    year: int,
    month: int,
) -> RevenueResponse:
    rooms_by_type = active_rooms_by_type(property_record, db)
    trend_generated: dict[int, Decimal] = defaultdict(lambda: ZERO)
    generated = ZERO
    payment_rows = db.execute(
        select(RentPayment, Resident.occupancy_start, Resident.occupancy_end)
        .join(Resident, Resident.id == RentPayment.resident_id)
        .where(
            RentPayment.property_id == property_record.id,
            Resident.property_id == property_record.id,
            RentPayment.year == year,
            RentPayment.month.between(1, 12),
            RentPayment.status == "paid",
        )
    )
    room_type_rates = {
        room_type.id: (room_type.name, room_type.monthly_rent)
        for room_type in db.scalars(
            select(RoomType).where(RoomType.property_id == property_record.id)
        )
    }
    generated_by_type_selected: dict[UUID, Decimal] = defaultdict(lambda: ZERO)
    generated_unattributed_selected: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for payment, occupancy_start, occupancy_end in payment_rows:
        payment_month_start = date(year, payment.month, 1)
        next_month = (
            date(year + 1, 1, 1)
            if payment.month == 12
            else date(year, payment.month + 1, 1)
        )
        if occupancy_start >= next_month or (
            occupancy_end is not None and occupancy_end <= payment_month_start
        ):
            continue

        room_type = room_type_rates.get(payment.room_type_id)
        amount = room_type[1] if room_type and room_type[1] is not None else payment.rent_amount
        if amount is None:
            continue
        trend_generated[payment.month] += amount
        if payment.month != month:
            continue
        generated += amount
        if payment.room_type_id in room_type_rates:
            generated_by_type_selected[payment.room_type_id] += amount
        else:
            category = payment.room_type_name or UNATTRIBUTED_CATEGORY
            generated_unattributed_selected[category] += amount

    breakdown: list[RevenueBreakdownItem] = []
    ideal_total = ZERO
    ideal_complete = True
    missing_price_items: list[str] = []
    for room_type_id, room_rows in rooms_by_type.items():
        room_type = room_rows[0][1]
        rent = room_type.monthly_rent
        room_capacity = sum(room.capacity for room, _ in room_rows)
        if rent is None:
            ideal_complete = False
            missing_price_items.append(room_type.name)
            type_ideal = None
        else:
            type_ideal = rent * room_capacity
            ideal_total += type_ideal
        generated_for_type = generated_by_type_selected.pop(room_type_id, ZERO)
        breakdown.append(
            RevenueBreakdownItem(
                category=room_type.name,
                category_id=room_type_id,
                generated_revenue=generated_for_type,
                ideal_revenue=type_ideal,
                active_rooms=len(room_rows),
                active_capacity=room_capacity,
                missing_rooms=len(room_rows) if rent is None else 0,
            )
        )

    for room_type_id, amount in generated_by_type_selected.items():
        room_type = room_type_rates.get(room_type_id)
        breakdown.append(
            RevenueBreakdownItem(
                category=room_type[0] if room_type else "Unknown room type",
                category_id=room_type_id,
                generated_revenue=amount,
                ideal_revenue=None,
                active_rooms=0,
                active_capacity=0,
            )
        )
    for category, amount in generated_unattributed_selected.items():
        breakdown.append(
            RevenueBreakdownItem(
                category=category,
                category_id=None,
                generated_revenue=amount,
                ideal_revenue=None,
            )
        )

    ideal = ideal_total if ideal_complete else None
    trend = []
    for index in range(1, 13):
        month_ideal = ideal_total if ideal_complete else None
        trend.append(
            RevenueTrendPoint(
                label=calendar.month_abbr[index],
                year=year,
                month=index,
                generated_revenue=trend_generated[index],
                ideal_revenue=month_ideal,
            )
        )

    return RevenueResponse(
        property_type="pg",
        year=year,
        month=month,
        period_label=f"{calendar.month_name[month]} {year}",
        generated_revenue=generated,
        ideal_revenue=ideal,
        achievement_percentage=achievement(generated, ideal),
        ideal_revenue_complete=ideal_complete,
        missing_price_items=missing_price_items,
        generated_revenue_basis=(
            "Configured room-type monthly rent per occupant with a paid rent record whose occupancy overlaps "
            "this month; pending and waived records are excluded. Historical payments without a room-type "
            "snapshot use their saved rent amount."
        ),
        breakdown=sorted(breakdown, key=lambda item: item.category.casefold()),
        trend=trend,
    )


def apartment_revenue(
    property_record: Property,
    db: Session,
    year: int,
) -> RevenueResponse:
    generated_by_year: dict[int, Decimal] = defaultdict(lambda: ZERO)
    payments = db.scalars(
        select(RentPayment).where(
            RentPayment.property_id == property_record.id,
            RentPayment.year.between(max(1900, year - 4), year),
            RentPayment.month.between(1, 12),
            RentPayment.status == "paid",
            RentPayment.rent_amount.is_not(None),
        )
    )
    for payment in payments:
        if payment.rent_amount is not None:
            generated_by_year[payment.year] += payment.rent_amount

    generated = generated_by_year[year]
    monthly_rent = property_record.apartment_monthly_rent
    ideal = monthly_rent * 12 if monthly_rent is not None else None
    trend = [
        RevenueTrendPoint(
            label=str(trend_year),
            year=trend_year,
            month=None,
            generated_revenue=generated_by_year[trend_year],
            ideal_revenue=ideal,
        )
        for trend_year in range(max(1900, year - 4), year + 1)
    ]
    return RevenueResponse(
        property_type="apartment",
        year=year,
        month=None,
        period_label=str(year),
        generated_revenue=generated,
        ideal_revenue=ideal,
        achievement_percentage=achievement(generated, ideal),
        ideal_revenue_complete=monthly_rent is not None,
        missing_price_items=[] if monthly_rent is not None else ["Apartment monthly rent"],
        generated_revenue_basis="Paid resident rent records in this year; pending and waived records are excluded.",
        breakdown=[
            RevenueBreakdownItem(
                category="Apartment",
                category_id=None,
                generated_revenue=generated,
                ideal_revenue=ideal,
            )
        ],
        trend=trend,
    )


@router.get("", response_model=RevenueResponse)
def get_property_revenue(
    property_id: UUID,
    year: int | None = Query(default=None, ge=1900, le=9998),
    month: int | None = Query(default=None, ge=1, le=12),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    today = date.today()
    reporting_year = year or today.year
    if property_record.property_type == "apartment":
        return apartment_revenue(property_record, db, reporting_year)

    reporting_month = month or today.month
    if property_record.property_type == "hotel":
        return hotel_revenue(property_record, db, reporting_year, reporting_month)
    return pg_revenue(property_record, db, reporting_year, reporting_month)
