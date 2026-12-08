from calendar import monthrange
from datetime import date, timezone
from pathlib import PurePosixPath
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.document import OccupantDocument
from app.models.occupancy import Booking, Guest, Resident
from app.models.property import Property
from app.models.user import User
from app.schemas.document import OccupantDocumentCreate, OccupantDocumentResponse

router = APIRouter(tags=["documents"])
MAX_FILE_SIZE = 5 * 1024 * 1024
ALLOWED_TYPES = {"application/pdf", "image/jpeg", "image/png"}


def add_months(value: date, months: int) -> date:
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    return date(year, month, min(value.day, monthrange(year, month)[1]))


def add_year(value: date) -> date:
    try:
        return value.replace(year=value.year + 1)
    except ValueError:  # 29 February -> 28 February in a non-leap year.
        return value.replace(year=value.year + 1, day=28)


def retention_deadline(db: Session, document: OccupantDocument) -> date | None:
    if document.status != "active":
        return None

    if document.guest_id is not None:
        bookings = list(db.scalars(select(Booking).where(Booking.guest_id == document.guest_id)))
        if not bookings:
            return None
        if any(booking.status in {"pending", "confirmed", "checked_in"} for booking in bookings):
            return None
        deadlines: list[date] = []
        for booking in bookings:
            if booking.status == "checked_out":
                checkout_date = booking.checked_out_at.date() if booking.checked_out_at is not None else booking.check_out
                deadlines.append(add_year(checkout_date))
            elif booking.status == "cancelled":
                cancelled_at = booking.cancelled_at or booking.updated_at
                if cancelled_at is not None:
                    if cancelled_at.tzinfo is not None:
                        cancelled_at = cancelled_at.astimezone(timezone.utc).replace(tzinfo=None)
                    deadlines.append(add_months(cancelled_at.date(), 1))
        return max(deadlines) if deadlines else None

    if document.resident_id is not None:
        resident = db.get(Resident, document.resident_id)
        if (
            resident is not None
            and resident.agreement_status == "moved_out"
            and resident.occupancy_end is not None
        ):
            return add_year(resident.occupancy_end)
    return None


def document_response(db: Session, document: OccupantDocument) -> dict:
    return {
        "id": document.id,
        "owner_id": document.owner_id,
        "property_id": document.property_id,
        "guest_id": document.guest_id,
        "resident_id": document.resident_id,
        "original_filename": document.original_filename,
        "content_type": document.content_type,
        "file_size": document.file_size,
        "relative_path": document.relative_path,
        "status": document.status,
        "uploaded_at": document.uploaded_at,
        "retention_deadline": retention_deadline(db, document),
    }


@router.get("/documents", response_model=list[OccupantDocumentResponse])
def list_my_documents(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    documents = db.scalars(
        select(OccupantDocument)
        .where(OccupantDocument.owner_id == current_user.id)
        .order_by(OccupantDocument.uploaded_at.desc())
    )
    return [document_response(db, document) for document in documents]


@router.post(
    "/properties/{property_id}/documents",
    response_model=OccupantDocumentResponse,
    status_code=status.HTTP_201_CREATED,
)
def register_local_document(
    property_id: UUID,
    payload: OccupantDocumentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = db.scalar(
        select(Property).where(Property.id == property_id, Property.owner_id == current_user.id)
    )
    if property_record is None:
        raise HTTPException(status_code=404, detail="Property not found")

    if payload.file_size > MAX_FILE_SIZE or payload.content_type not in ALLOWED_TYPES:
        raise HTTPException(status_code=422, detail="Unsupported document type or file size")

    path = PurePosixPath(payload.relative_path)
    if path.is_absolute() or ".." in path.parts or str(path) != payload.relative_path:
        raise HTTPException(status_code=422, detail="Invalid relative document path")
    if property_id.hex not in payload.relative_path.replace("-", ""):
        raise HTTPException(status_code=422, detail="Document path is not associated with this property")

    if payload.guest_id is not None:
        guest = db.scalar(
            select(Guest).where(
                Guest.id == payload.guest_id,
                Guest.property_id == property_id,
                Guest.owner_id == current_user.id,
            )
        )
        if guest is None:
            raise HTTPException(status_code=404, detail="Guest not found")
    else:
        resident = db.scalar(
            select(Resident).where(
                Resident.id == payload.resident_id,
                Resident.property_id == property_id,
            )
        )
        if resident is None:
            raise HTTPException(status_code=404, detail="Resident not found")

    document = OccupantDocument(
        owner_id=current_user.id,
        property_id=property_id,
        **payload.model_dump(),
    )
    db.add(document)
    db.commit()
    db.refresh(document)
    return document_response(db, document)


@router.patch("/documents/{document_id}/deleted", response_model=OccupantDocumentResponse)
def mark_local_document_deleted(
    document_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    document = db.scalar(
        select(OccupantDocument).where(
            OccupantDocument.id == document_id,
            OccupantDocument.owner_id == current_user.id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    if document.status == "legacy":
        raise HTTPException(status_code=409, detail="This document must be migrated to local storage first")
    deadline = retention_deadline(db, document)
    if deadline is None or deadline > date.today():
        raise HTTPException(status_code=409, detail="The document has not reached its retention deadline")
    if document.status != "deleted":
        document.status = "deleted"
        db.commit()
        db.refresh(document)
    return document_response(db, document)
