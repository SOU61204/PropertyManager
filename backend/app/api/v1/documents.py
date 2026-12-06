from datetime import datetime, timezone
from typing import Literal
from uuid import UUID, uuid4

from botocore.exceptions import BotoCoreError
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session
from urllib.parse import quote

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.document import OccupantDocument
from app.models.occupancy import Guest, Resident
from app.models.property import Property
from app.models.user import User
from app.schemas.document import (
    OccupantDocumentNoticeResponse,
    OccupantDocumentResponse,
    OccupantDocumentRetentionUpdate,
    OccupantDocumentUploadResult,
)
from app.services.document_retention import delete_document
from app.services.document_storage import DocumentStorage, create_document_storage
from app.services.document_validation import read_validated_upload

router = APIRouter(prefix="/properties/{property_id}/occupant-documents", tags=["occupant documents"])
SubjectType = Literal["guests", "residents"]


def _owned_property(property_id: UUID, db: Session, user: User) -> Property:
    property_record = db.get(Property, property_id)
    if property_record is None or property_record.owner_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Property not found")
    return property_record


def _owned_subject(
    property_id: UUID,
    subject_type: SubjectType,
    subject_id: UUID,
    db: Session,
) -> tuple[UUID | None, UUID | None]:
    if subject_type == "guests":
        guest = db.get(Guest, subject_id)
        if guest is None or guest.property_id != property_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Guest not found")
        return guest.id, None

    resident = db.get(Resident, subject_id)
    if resident is None or resident.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resident not found")
    return None, resident.id


def _owned_document(property_id: UUID, document_id: UUID, db: Session, user: User) -> OccupantDocument:
    _owned_property(property_id, db, user)
    document = db.get(OccupantDocument, document_id)
    if document is None or document.property_id != property_id or document.owner_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document


def _storage() -> DocumentStorage:
    try:
        return create_document_storage()
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.get("/retention-notices", response_model=list[OccupantDocumentNoticeResponse])
def list_retention_notices(
    property_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _owned_property(property_id, db, current_user)
    now = datetime.now(timezone.utc)
    rows = db.execute(
        select(OccupantDocument, Guest.full_name, Resident.full_name)
        .outerjoin(Guest, OccupantDocument.guest_id == Guest.id)
        .outerjoin(Resident, OccupantDocument.resident_id == Resident.id)
        .where(
            OccupantDocument.property_id == property_id,
            OccupantDocument.status == "active",
            OccupantDocument.retention_notice_sent_at.is_not(None),
            OccupantDocument.scheduled_deletion_at > now,
        )
        .order_by(OccupantDocument.scheduled_deletion_at)
    )
    notices = []
    for document, guest_name, resident_name in rows:
        subject_id = document.guest_id or document.resident_id
        subject_name = guest_name if document.guest_id is not None else resident_name
        if subject_id is None or subject_name is None or document.scheduled_deletion_at is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A document retention notice references an unavailable occupant",
            )
        notices.append({
            "document_id": document.id,
            "subject_type": "guests" if document.guest_id is not None else "residents",
            "subject_id": subject_id,
            "subject_name": subject_name,
            "original_filename": document.original_filename,
            "scheduled_deletion_at": document.scheduled_deletion_at,
        })
    return notices


@router.get("/{subject_type}/{subject_id}", response_model=list[OccupantDocumentResponse])
def list_documents(
    property_id: UUID,
    subject_type: SubjectType,
    subject_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _owned_property(property_id, db, current_user)
    guest_id, resident_id = _owned_subject(property_id, subject_type, subject_id, db)
    subject_column = OccupantDocument.guest_id if guest_id is not None else OccupantDocument.resident_id
    subject_value = guest_id if guest_id is not None else resident_id
    return list(
        db.scalars(
            select(OccupantDocument)
            .where(
                OccupantDocument.property_id == property_id,
                subject_column == subject_value,
            )
            .order_by(OccupantDocument.uploaded_at.desc())
        )
    )


@router.post(
    "/{subject_type}/{subject_id}",
    response_model=OccupantDocumentUploadResult,
    status_code=status.HTTP_201_CREATED,
)
async def upload_documents(
    property_id: UUID,
    subject_type: SubjectType,
    subject_id: UUID,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = _owned_property(property_id, db, current_user)
    if not property_record.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This property is archived")
    guest_id, resident_id = _owned_subject(property_id, subject_type, subject_id, db)
    settings = get_settings()
    if not files:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Select at least one document")
    if len(files) > settings.document_max_files_per_upload:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"You can upload at most {settings.document_max_files_per_upload} documents at a time",
        )

    validated = [
        await read_validated_upload(file, settings.document_max_file_size_bytes)
        for file in files
    ]
    storage = _storage()
    uploaded: list[OccupantDocument] = []
    failures: list[dict[str, str | UUID]] = []

    for (filename, content_type, content) in validated:
        document = OccupantDocument(
            owner_id=current_user.id,
            property_id=property_id,
            guest_id=guest_id,
            resident_id=resident_id,
            original_filename=filename,
            content_type=content_type,
            file_size=len(content),
            storage_key=f"{property_id}/{subject_type}/{subject_id}/{uuid4().hex}",
            status="pending_upload",
        )
        db.add(document)
        db.commit()
        try:
            storage.put(document.storage_key, content, content_type)
        except (OSError, BotoCoreError, RuntimeError) as exc:
            document.last_storage_error = type(exc).__name__[:255]
            db.commit()
            failures.append({
                "document_id": document.id,
                "filename": filename,
                "message": "Storage failed; retry this upload from the document list.",
            })
            continue

        document.status = "active"
        document.last_storage_error = None
        db.commit()
        db.refresh(document)
        uploaded.append(document)

    return {"uploaded": uploaded, "failed": failures}


@router.put("/{document_id}/retry-upload", response_model=OccupantDocumentResponse)
async def retry_upload(
    property_id: UUID,
    document_id: UUID,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = _owned_property(property_id, db, current_user)
    if not property_record.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This property is archived")
    document = _owned_document(property_id, document_id, db, current_user)
    if document.status != "pending_upload":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Only failed uploads can be retried")
    filename, content_type, content = await read_validated_upload(
        file, get_settings().document_max_file_size_bytes
    )
    if filename != document.original_filename:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Select the same document to retry")
    if content_type != document.content_type:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Document type does not match the failed upload")

    try:
        _storage().put(document.storage_key, content, content_type)
    except (OSError, BotoCoreError, RuntimeError) as exc:
        document.last_storage_error = type(exc).__name__[:255]
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Document storage is unavailable; retry the upload later",
        ) from exc

    document.status = "active"
    document.last_storage_error = None
    db.commit()
    db.refresh(document)
    return document


@router.get("/documents/{document_id}/content")
def get_document_content(
    property_id: UUID,
    document_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    document = _owned_document(property_id, document_id, db, current_user)
    if document.status != "active":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Document is not available")
    try:
        content = _storage().get(document.storage_key)
    except (OSError, BotoCoreError, RuntimeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Document storage is unavailable",
        ) from exc
    return Response(
        content=content,
        media_type=document.content_type,
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{quote(document.original_filename)}",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.patch("/{document_id}/retention", response_model=OccupantDocumentResponse)
def update_document_retention(
    property_id: UUID,
    document_id: UUID,
    payload: OccupantDocumentRetentionUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    document = _owned_document(property_id, document_id, db, current_user)
    if document.status == "pending_delete":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Document deletion is already in progress")
    values = payload.model_dump(exclude_unset=True)
    extension = values.get("retention_extension_until")
    if extension is not None:
        now = datetime.now(timezone.utc)
        normalized_extension = extension.replace(tzinfo=timezone.utc) if extension.tzinfo is None else extension
        if normalized_extension <= now:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Retention extension must be in the future",
            )
    for field, value in values.items():
        setattr(document, field, value)
    db.commit()
    db.refresh(document)
    return document


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_document(
    property_id: UUID,
    document_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    document = _owned_document(property_id, document_id, db, current_user)
    if document.status == "pending_delete" and document.pending_delete_reason not in {"owner_request", "property_delete"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Document deletion is managed by retention")
    if document.legal_hold:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A document on legal hold cannot be deleted")
    if not delete_document(db, document, _storage(), "owner_request"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Document deletion failed; it remains queued for retry",
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
