from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.occupancy import Booking, Guest, RentPayment, Resident
from app.models.property import Property
from app.models.room import Room
from app.models.room_type import RoomType
from app.models.user import User
from app.schemas.occupancy import (
    BookingCreate,
    BookingResponse,
    BookingUpdate,
    GuestCreate,
    GuestResponse,
    RentPaymentResponse,
    RentPaymentStatusUpdate,
    ResidentCreate,
    ResidentResponse,
    ResidentUpdate,
)
from app.services.booking_lifecycle import update_due_booking_statuses
from app.services.resident_lifecycle import move_in_due_residents

router = APIRouter(prefix="/properties/{property_id}", tags=["occupancy"])
ACTIVE_BOOKING_STATUSES = {"pending", "confirmed", "checked_in"}


def owned_property(property_id: UUID, db: Session, user: User) -> Property:
    property_record = db.get(Property, property_id)
    if property_record is None or property_record.owner_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Property not found")
    return property_record


def owned_room(property_id: UUID, room_id: UUID, db: Session) -> Room:
    room = db.get(Room, room_id)
    if room is None or room.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    return room


def require_active_property(property_record: Property) -> None:
    if not property_record.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This property is archived")


BOOKING_TRANSITIONS = {
    "pending": {"confirmed", "cancelled"},
    "confirmed": {"checked_in", "cancelled"},
    "checked_in": {"checked_out"},
    "checked_out": set(),
    "cancelled": set(),
}


def transition_booking(booking: Booking, new_status: str) -> None:
    if new_status == booking.status:
        return
    if new_status not in BOOKING_TRANSITIONS.get(booking.status, set()):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Booking cannot transition from {booking.status} to {new_status}",
        )
    booking.status = new_status


def validate_resident_capacity(
    db: Session,
    room: Room,
    occupancy_start: date,
    occupancy_end: date | None,
    *,
    exclude_resident_id: UUID | None = None,
) -> None:
    statement = select(func.count(Resident.id)).where(
        Resident.room_id == room.id,
        Resident.is_active.is_(True),
        Resident.agreement_status.in_(("draft", "confirmed", "moved_in")),
        or_(Resident.occupancy_end.is_(None), Resident.occupancy_end > occupancy_start),
    )
    if occupancy_end is not None:
        statement = statement.where(Resident.occupancy_start < occupancy_end)
    if exclude_resident_id is not None:
        statement = statement.where(Resident.id != exclude_resident_id)
    if db.scalar(statement) >= room.capacity:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Room capacity is already allocated for these dates")


def get_resident_rent_details(
    db: Session,
    property_record: Property,
    resident: Resident,
) -> tuple[Decimal | None, UUID | None, str | None]:
    if property_record.property_type == "apartment":
        return property_record.apartment_monthly_rent, None, None
    if property_record.property_type != "pg" or resident.room_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Rent payments are only available for apartment and PG residents with a room assignment",
        )

    room = db.get(Room, resident.room_id)
    if room is None or room.property_id != property_record.id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Resident room assignment is unavailable")
    room_type = db.get(RoomType, room.room_type_id)
    if room_type is None or room_type.property_id != property_record.id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Resident room type is unavailable")
    return room_type.monthly_rent, room_type.id, room_type.name


def update_rent_payment_due_status(payment: RentPayment, today: date) -> None:
    if payment.status in {"paid", "waived"}:
        return
    due_date = (
        date(payment.year, payment.month, payment.rent_due_day)
        if payment.rent_due_day is not None
        else None
    )
    payment.status = "overdue" if due_date is not None and today > due_date else "due"


def find_resident(
    db: Session,
    property_id: UUID,
    resident_id: UUID,
) -> Resident:
    resident = db.get(Resident, resident_id)
    if resident is None or resident.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resident not found")
    return resident


@router.get("/guests", response_model=list[GuestResponse])
def list_guests(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned_property(property_id, db, current_user)
    return list(db.scalars(select(Guest).where(Guest.property_id == property_id).order_by(Guest.full_name)))


@router.post("/guests", response_model=GuestResponse, status_code=status.HTTP_201_CREATED)
def create_guest(
    property_id: UUID,
    payload: GuestCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    require_active_property(property_record)
    guest = Guest(owner_id=current_user.id, property_id=property_id, **payload.model_dump())
    db.add(guest)
    db.commit()
    db.refresh(guest)
    return guest


def validate_booking_overlap(
    db: Session,
    room_id: UUID,
    check_in: date,
    check_out: date,
    exclude_booking_id: UUID | None = None,
) -> None:
    statement = select(Booking).where(
        Booking.room_id == room_id,
        Booking.status.in_(ACTIVE_BOOKING_STATUSES),
        Booking.check_in < check_out,
        Booking.check_out > check_in,
    )
    if exclude_booking_id:
        statement = statement.where(Booking.id != exclude_booking_id)
    if db.scalar(statement.limit(1)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The room is already booked for these dates")


@router.get("/bookings", response_model=list[BookingResponse])
def list_bookings(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned_property(property_id, db, current_user)
    update_due_booking_statuses(db)
    return list(db.scalars(select(Booking).where(Booking.property_id == property_id).order_by(Booking.check_in)))


@router.post("/bookings", response_model=BookingResponse, status_code=status.HTTP_201_CREATED)
def create_booking(
    property_id: UUID,
    payload: BookingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    require_active_property(property_record)
    room = owned_room(property_id, payload.room_id, db)
    if not room.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Archived rooms cannot be booked")
    if payload.number_of_guests > room.capacity:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Guest count exceeds room capacity")
    validate_booking_overlap(db, room.id, payload.check_in, payload.check_out)

    guest_id = payload.guest_id
    if guest_id is not None:
        guest = db.get(Guest, guest_id)
        if guest is None or guest.property_id != property_id or guest.owner_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Guest not found")
    else:
        guest = Guest(
            owner_id=current_user.id,
            property_id=property_id,
            full_name=payload.guest_name.strip(),
            phone_number=payload.guest_phone_number.strip(),
        )
        db.add(guest)
        db.flush()
        guest_id = guest.id

    booking = Booking(
        property_id=property_id,
        guest_id=guest_id,
        status="confirmed",
        **payload.model_dump(exclude={"guest_id", "guest_name", "guest_phone_number"}),
    )
    db.add(booking)
    try:
        db.commit()
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The room booking conflicts with another reservation") from exc
    db.refresh(booking)
    return booking


@router.patch("/bookings/{booking_id}", response_model=BookingResponse)
def update_booking(
    property_id: UUID,
    booking_id: UUID,
    payload: BookingUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    update_due_booking_statuses(db)
    booking = db.get(Booking, booking_id)
    if booking is None or booking.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    values = payload.model_dump(exclude_unset=True)
    allocation_fields = {"room_id", "check_in", "check_out", "number_of_guests"}
    if allocation_fields.intersection(values):
        require_active_property(property_record)
    required_fields = {
        "guest_id",
        "room_id",
        "check_in",
        "check_out",
        "number_of_guests",
        "total_amount",
        "status",
    }
    if any(field in values and values[field] is None for field in required_fields):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Required booking fields cannot be null")
    room_id = values.get("room_id", booking.room_id)
    if room_id is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A room assignment is required")
    room = owned_room(property_id, room_id, db)
    if "room_id" in values and room_id != booking.room_id and not room.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Archived rooms cannot be booked")
    check_in = values.get("check_in", booking.check_in)
    check_out = values.get("check_out", booking.check_out)
    if check_in is None or check_out is None or check_out <= check_in:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="check_out must be after check_in")
    number_of_guests = values.get("number_of_guests", booking.number_of_guests)
    if number_of_guests > room.capacity:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Guest count exceeds room capacity")
    if "guest_id" in values:
        guest = db.get(Guest, values["guest_id"])
        if guest is None or guest.property_id != property_id or guest.owner_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Guest not found")
    previous_status = booking.status
    if "status" in values:
        transition_booking(booking, values["status"])
    if booking.status != previous_status:
        if booking.status == "cancelled":
            booking.cancelled_at = datetime.now(timezone.utc)
        elif booking.status == "checked_out":
            booking.checked_out_at = datetime.now(timezone.utc)
    if values.get("status", booking.status) != "cancelled":
        validate_booking_overlap(db, room.id, check_in, check_out, booking.id)
    for field, value in values.items():
        setattr(booking, field, value)
    db.commit()
    db.refresh(booking)
    return booking


@router.post("/bookings/{booking_id}/cancel", response_model=BookingResponse)
def cancel_booking(
    property_id: UUID,
    booking_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned_property(property_id, db, current_user)
    booking = db.get(Booking, booking_id)
    if booking is None or booking.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    previous_status = booking.status
    transition_booking(booking, "cancelled")
    if booking.status != previous_status:
        booking.cancelled_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(booking)
    return booking


@router.post("/bookings/{booking_id}/check-in", response_model=BookingResponse)
def check_in_booking(
    property_id: UUID,
    booking_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned_property(property_id, db, current_user)
    update_due_booking_statuses(db)
    booking = db.get(Booking, booking_id)
    if booking is None or booking.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    if booking.status == "checked_in":
        return booking
    if (
        booking.status not in {"pending", "confirmed"}
        or booking.check_in > date.today()
        or booking.check_out <= date.today()
    ):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This booking is no longer eligible for check-in")
    transition_booking(booking, "checked_in")
    db.commit()
    db.refresh(booking)
    return booking


@router.post("/bookings/{booking_id}/check-out", response_model=BookingResponse)
def check_out_booking(
    property_id: UUID,
    booking_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned_property(property_id, db, current_user)
    booking = db.get(Booking, booking_id)
    if booking is None or booking.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    previous_status = booking.status
    transition_booking(booking, "checked_out")
    if booking.status != previous_status:
        booking.checked_out_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(booking)
    return booking


@router.get("/availability")
def room_availability(
    property_id: UUID,
    check_in: date = Query(...),
    check_out: date = Query(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned_property(property_id, db, current_user)
    update_due_booking_statuses(db)
    if check_out <= check_in:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="check_out must be after check_in")
    rooms = list(db.scalars(select(Room).where(Room.property_id == property_id, Room.is_active.is_(True))))
    available = []
    unavailable = []
    for room in rooms:
        conflicting = db.scalar(
            select(Booking).where(
                Booking.room_id == room.id,
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                Booking.check_in < check_out,
                Booking.check_out > check_in,
            ).limit(1)
        )
        (unavailable if conflicting else available).append({"id": str(room.id), "identifier": room.identifier, "capacity": room.capacity})
    return {"available": available, "unavailable": unavailable}


@router.get("/residents", response_model=list[ResidentResponse])
def list_residents(
    property_id: UUID,
    active_only: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned_property(property_id, db, current_user)
    move_in_due_residents(db)
    statement = select(Resident).where(Resident.property_id == property_id)
    if active_only:
        statement = statement.where(Resident.is_active.is_(True))
    return list(db.scalars(statement.order_by(Resident.occupancy_start)))


@router.get(
    "/residents/{resident_id}/rent-payments",
    response_model=list[RentPaymentResponse],
)
def list_rent_payments(
    property_id: UUID,
    resident_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    if property_record.property_type not in {"pg", "apartment"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Rent payments are only available for PG and apartment properties",
        )

    move_in_due_residents(db)
    resident = find_resident(db, property_id, resident_id)
    monthly_rent, room_type_id, room_type_name = get_resident_rent_details(
        db,
        property_record,
        resident,
    )
    today = date.today()
    last_eligible_date = min(today, resident.occupancy_end) if resident.occupancy_end else today
    can_generate_payments = (
        resident.agreement_status in {"moved_in", "moved_out"}
        and resident.occupancy_start <= last_eligible_date
    )
    existing_payments = list(
        db.scalars(
            select(RentPayment)
            .where(
                RentPayment.property_id == property_id,
                RentPayment.resident_id == resident_id,
            )
            .order_by(RentPayment.year, RentPayment.month)
        )
    )
    payment_by_period = {
        (payment.year, payment.month): payment
        for payment in existing_payments
    }

    if can_generate_payments:
        year = resident.occupancy_start.year
        month = resident.occupancy_start.month
        while (year, month) <= (last_eligible_date.year, last_eligible_date.month):
            payment = payment_by_period.get((year, month))
            if payment is None:
                payment = RentPayment(
                    property_id=property_id,
                    resident_id=resident_id,
                    room_type_id=room_type_id,
                    room_type_name=room_type_name,
                    year=year,
                    month=month,
                    rent_amount=monthly_rent,
                    rent_due_day=property_record.rent_due_day,
                    status="due",
                )
                db.add(payment)
                payment_by_period[(year, month)] = payment
            update_rent_payment_due_status(payment, today)

            if month == 12:
                year += 1
                month = 1
            else:
                month += 1

    for payment in existing_payments:
        update_rent_payment_due_status(payment, today)

    db.commit()
    return list(
        db.scalars(
            select(RentPayment)
            .where(
                RentPayment.property_id == property_id,
                RentPayment.resident_id == resident_id,
            )
            .order_by(RentPayment.year, RentPayment.month)
        )
    )


@router.patch(
    "/residents/{resident_id}/rent-payments/{payment_id}",
    response_model=RentPaymentResponse,
)
def update_rent_payment_status(
    property_id: UUID,
    resident_id: UUID,
    payment_id: UUID,
    payload: RentPaymentStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    require_active_property(property_record)
    if property_record.property_type not in {"pg", "apartment"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Rent payments are only available for PG and apartment properties",
        )
    resident = find_resident(db, property_id, resident_id)
    payment = db.scalar(
        select(RentPayment).where(
            RentPayment.id == payment_id,
            RentPayment.property_id == property_id,
            RentPayment.resident_id == resident.id,
        )
    )
    if payment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rent payment not found")

    update_rent_payment_due_status(payment, date.today())
    if payment.status not in {"due", "overdue"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only due or overdue rent payments can be updated",
        )
    if payment.rent_amount is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Configure the resident's monthly rent before recording a payment",
        )

    payment.status = payload.status
    db.commit()
    db.refresh(payment)
    return payment


@router.post("/residents", response_model=ResidentResponse, status_code=status.HTTP_201_CREATED)
def create_resident(
    property_id: UUID,
    payload: ResidentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    require_active_property(property_record)
    if property_record.property_type == "apartment":
        if payload.room_id is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Apartment residents are managed without room assignments",
            )
    else:
        if payload.room_id is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A room assignment is required")
        room = owned_room(property_id, payload.room_id, db)
        if not room.is_active:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Archived rooms cannot receive residents")
        validate_resident_capacity(db, room, payload.occupancy_start, payload.occupancy_end)
    resident_values = payload.model_dump()
    if property_record.property_type == "apartment" and resident_values["agreement_status"] in {"draft", "confirmed"}:
        resident_values["agreement_status"] = "moved_in"
    resident = Resident(property_id=property_id, is_active=True, **resident_values)
    db.add(resident)
    db.commit()
    db.refresh(resident)
    return resident


@router.patch("/residents/{resident_id}", response_model=ResidentResponse)
def update_resident(
    property_id: UUID,
    resident_id: UUID,
    payload: ResidentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    resident = db.get(Resident, resident_id)
    if resident is None or resident.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resident not found")
    values = payload.model_dump(exclude_unset=True)
    if any(field in values and values[field] is None for field in ("full_name", "phone_number")):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Resident name and phone number cannot be null",
        )
    allocation_fields = {"room_id", "occupancy_start"}
    if allocation_fields.intersection(values):
        require_active_property(property_record)
        if resident.agreement_status in {"cancelled", "moved_out"}:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A completed resident allocation cannot be changed")
    if "room_id" in values and property_record.property_type == "apartment":
        if values["room_id"] is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Apartment residents are managed without room assignments",
            )
    elif "room_id" in values and values["room_id"] is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A room assignment is required",
        )
    target_room_id = values.get("room_id", resident.room_id)
    occupancy_start = values.get("occupancy_start", resident.occupancy_start)
    occupancy_end = resident.occupancy_end
    if occupancy_start is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Occupancy start date cannot be null")
    if occupancy_end is not None and occupancy_end <= occupancy_start:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Occupancy end date must be after the start date",
        )
    if property_record.property_type != "apartment" and target_room_id is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A room assignment is required")
    if (
        target_room_id is not None
        and resident.is_active
        and resident.agreement_status not in {"cancelled", "moved_out"}
        and allocation_fields.intersection(values)
    ):
        room = owned_room(property_id, target_room_id, db)
        if not room.is_active:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Archived rooms cannot receive residents")
        validate_resident_capacity(
            db,
            room,
            occupancy_start,
            occupancy_end,
            exclude_resident_id=resident.id,
        )
    for field, value in values.items():
        setattr(resident, field, value)
    db.commit()
    db.refresh(resident)
    return resident


@router.post("/residents/{resident_id}/move-out", response_model=ResidentResponse)
def move_out_resident(
    property_id: UUID,
    resident_id: UUID,
    move_out_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    if move_out_date is None:
        move_out_date = date.today()
    resident = db.get(Resident, resident_id)
    if resident is None or resident.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resident not found")
    if move_out_date <= resident.occupancy_start:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Move-out date must be after occupancy start")
    if not resident.is_active or resident.agreement_status in {"cancelled", "moved_out"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Resident is not currently eligible to move out")
    if property_record.property_type == "pg" and resident.agreement_status != "moved_in":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Only moved-in residents can move out")
    resident.occupancy_end = move_out_date
    resident.is_active = False
    resident.agreement_status = "moved_out"
    db.commit()
    db.refresh(resident)
    return resident


@router.post("/residents/{resident_id}/move-in", response_model=ResidentResponse)
def move_in_resident(
    property_id: UUID,
    resident_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    resident = db.get(Resident, resident_id)
    if resident is None or resident.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resident not found")
    if property_record.property_type != "pg":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Move-in workflow is only available for PG properties")
    if resident.agreement_status not in {"draft", "confirmed"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Resident is not eligible to move in")
    if resident.occupancy_start > date.today():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Resident cannot move in before the occupancy start date")
    if resident.room_id is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A room assignment is required to move in")

    room = owned_room(property_id, resident.room_id, db)
    if not room.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Archived rooms cannot receive residents")
    validate_resident_capacity(
        db,
        room,
        resident.occupancy_start,
        resident.occupancy_end,
        exclude_resident_id=resident.id,
    )

    resident.agreement_status = "moved_in"
    resident.is_active = True
    db.commit()
    db.refresh(resident)
    return resident


@router.post("/residents/{resident_id}/cancel", response_model=ResidentResponse)
def cancel_resident(
    property_id: UUID,
    resident_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = owned_property(property_id, db, current_user)
    if property_record.property_type != "pg":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cancellation workflow is only available for PG properties")
    resident = db.get(Resident, resident_id)
    if resident is None or resident.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resident not found")
    if resident.agreement_status not in {"draft", "confirmed"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Only confirmed residents can be cancelled")
    resident.agreement_status = "cancelled"
    resident.is_active = False
    db.commit()
    db.refresh(resident)
    return resident
