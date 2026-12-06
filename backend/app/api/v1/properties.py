from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.document import OccupantDocument
from app.models.occupancy import Booking, Guest, RentPayment, Resident
from app.models.property import Property
from app.models.room import Room
from app.models.room_type import RoomType
from app.models.user import User
from app.schemas.property import PropertyCreate, PropertyResponse, PropertyUpdate
from app.services.document_retention import delete_document
from app.services.document_storage import create_document_storage

router = APIRouter(prefix="/properties", tags=["properties"])


def get_owned_property(property_id: UUID, db: Session, owner_id: UUID) -> Property:
    property_record = db.get(Property, property_id)
    if property_record is None or property_record.owner_id != owner_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Property not found")
    return property_record


def require_active_property(property_record: Property) -> None:
    if not property_record.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This property is archived")


@router.get("", response_model=list[PropertyResponse])
def list_properties(
    include_archived: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    statement = select(Property).where(Property.owner_id == current_user.id)
    if not include_archived:
        statement = statement.where(Property.is_active.is_(True))
    return list(db.scalars(statement.order_by(Property.created_at)))


@router.post("", response_model=PropertyResponse, status_code=status.HTTP_201_CREATED)
def create_property(
    payload: PropertyCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = Property(owner_id=current_user.id, **payload.model_dump())
    db.add(property_record)
    db.commit()
    db.refresh(property_record)
    return property_record


@router.get("/{property_id}", response_model=PropertyResponse)
def get_property(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return get_owned_property(property_id, db, current_user.id)


@router.patch("/{property_id}", response_model=PropertyResponse)
def update_property(
    property_id: UUID,
    payload: PropertyUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user.id)
    values = payload.model_dump(exclude_unset=True)
    required_fields = {
        "name",
        "property_type",
        "address",
        "city",
        "state",
        "country",
        "postal_code",
        "contact_number",
    }
    if any(field in values and values[field] is None for field in required_fields):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Required property fields cannot be null",
        )
    for field, value in values.items():
        setattr(property_record, field, value)
    db.commit()
    db.refresh(property_record)
    return property_record


@router.post("/{property_id}/archive", response_model=PropertyResponse)
def archive_property(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user.id)
    property_record.is_active = False
    db.commit()
    db.refresh(property_record)
    return property_record


@router.post("/{property_id}/restore", response_model=PropertyResponse)
def restore_property(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user.id)
    property_record.is_active = True
    db.commit()
    db.refresh(property_record)
    return property_record


@router.delete("/{property_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_property(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user.id)
    documents = list(
        db.scalars(
            select(OccupantDocument)
            .where(OccupantDocument.property_id == property_id)
            .order_by(OccupantDocument.id)
        )
    )
    if any(document.legal_hold for document in documents):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Remove all document legal holds before deleting this property",
        )
    if documents:
        try:
            storage = create_document_storage()
        except RuntimeError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc),
            ) from exc
        for document in documents:
            if not delete_document(db, document, storage, "property_delete"):
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Property documents could not be removed; retry property deletion later",
                )
    for model in (Booking, RentPayment, Resident, Guest, Room, RoomType):
        db.execute(delete(model).where(model.property_id == property_id))
    db.delete(property_record)
    db.commit()
