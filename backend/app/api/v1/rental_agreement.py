
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.property import Property
from app.models.room_type import RoomType
from app.models.user import User
from app.schemas.rental_agreement import (
    RentalAgreementResponse,
    RentalAgreementUpdate,
    RentalRoomTypeResponse,
)

router = APIRouter(
    prefix="/properties/{property_id}/rental-agreement",
    tags=["rental-agreement"],
)


def get_owned_property(
    property_id: UUID,
    db: Session,
    user: User,
) -> Property:
    property_record = db.get(Property, property_id)

    if property_record is None or property_record.owner_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Property not found",
        )

    return property_record


def validate_rental_property(property_record: Property) -> None:
    if property_record.property_type not in ("pg", "apartment"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Rental agreements are only available for PG and apartment properties",
        )

    if not property_record.is_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This property is archived",
        )


def build_rental_response(
    property_record: Property,
    db: Session,
) -> RentalAgreementResponse:
    room_types = []

    if property_record.property_type == "pg":
        room_types = list(
            db.scalars(
                select(RoomType)
                .where(RoomType.property_id == property_record.id)
                .order_by(RoomType.name)
            )
        )

    return RentalAgreementResponse(
        property_id=property_record.id,
        property_type=property_record.property_type,
        rent_due_day=property_record.rent_due_day,
        apartment_monthly_rent=property_record.apartment_monthly_rent,
        room_types=[
            RentalRoomTypeResponse.model_validate(room_type)
            for room_type in room_types
        ],
    )


@router.get("", response_model=RentalAgreementResponse)
def get_rental_agreement(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    validate_rental_property(property_record)

    return build_rental_response(property_record, db)


@router.patch("", response_model=RentalAgreementResponse)
def update_rental_agreement(
    property_id: UUID,
    payload: RentalAgreementUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    validate_rental_property(property_record)

    values = payload.model_dump(exclude_unset=True)

    if (
        property_record.property_type == "pg"
        and "apartment_monthly_rent" in values
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Apartment monthly rent cannot be configured for a PG property",
        )

    for field, value in values.items():
        setattr(property_record, field, value)

    db.commit()
    db.refresh(property_record)

    return build_rental_response(property_record, db)
