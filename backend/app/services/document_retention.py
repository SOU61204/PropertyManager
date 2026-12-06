import logging
from datetime import date, datetime, time, timedelta, timezone
from uuid import UUID

from botocore.exceptions import BotoCoreError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import SessionLocal
from app.models.document import DocumentDeletionAudit, OccupantDocument
from app.models.occupancy import Booking, Resident
from app.services.document_storage import DocumentStorage, create_document_storage

logger = logging.getLogger(__name__)


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _at_utc_midnight(value: date) -> datetime:
    return datetime.combine(value, time.min, tzinfo=timezone.utc)


def _same_instant(left: datetime | None, right: datetime | None) -> bool:
    if left is None or right is None:
        return left is right
    return _as_utc(left) == _as_utc(right)


def _add_years(value: date, years: int) -> date:
    try:
        return value.replace(year=value.year + years)
    except ValueError:
        return value.replace(year=value.year + years, day=28)


def _guest_retention_deadline(bookings: list[Booking]) -> datetime | None:
    if not bookings or any(booking.status in {"pending", "confirmed", "checked_in"} for booking in bookings):
        return None

    deadlines = [
        _at_utc_midnight(_add_years(booking.check_out, get_settings().document_retention_years))
        for booking in bookings
        if booking.status == "checked_out"
    ]
    deadlines.extend(
        _as_utc(booking.updated_at) + timedelta(days=get_settings().document_cancelled_retention_days)
        for booking in bookings
        if booking.status == "cancelled" and booking.updated_at is not None
    )
    return max(deadlines) if deadlines else None


def _resident_retention_deadline(resident: Resident) -> datetime | None:
    settings = get_settings()
    if resident.agreement_status == "moved_out" and resident.occupancy_end is not None:
        return _at_utc_midnight(_add_years(resident.occupancy_end, settings.document_retention_years))
    if resident.agreement_status == "cancelled" and resident.updated_at is not None:
        return _as_utc(resident.updated_at) + timedelta(days=settings.document_cancelled_retention_days)
    return None


def delete_document(
    db: Session,
    document: OccupantDocument,
    storage: DocumentStorage,
    reason: str,
    now: datetime | None = None,
) -> bool:
    if document.legal_hold:
        return False

    document.status = "pending_delete"
    document.pending_delete_reason = reason
    db.commit()
    try:
        storage.delete(document.storage_key)
    except (OSError, BotoCoreError, RuntimeError) as exc:
        document.delete_attempts += 1
        document.last_storage_error = type(exc).__name__[:255]
        db.commit()
        logger.warning("Document storage deletion failed for document %s: %s", document.id, type(exc).__name__)
        return False

    db.add(
        DocumentDeletionAudit(
            document_id=document.id,
            owner_id=document.owner_id,
            property_id=document.property_id,
            deleted_at=now or datetime.now(timezone.utc),
            reason=reason,
        )
    )
    db.delete(document)
    db.commit()
    return True


def recalculate_document_retention(db: Session, now: datetime | None = None) -> None:
    settings = get_settings()
    current_time = _as_utc(now or datetime.now(timezone.utc))
    pending_deletes = list(
        db.scalars(
            select(OccupantDocument).where(OccupantDocument.status == "pending_delete")
        )
    )
    documents = list(
        db.scalars(
            select(OccupantDocument).where(OccupantDocument.status != "pending_delete")
        )
    )
    guest_ids = {document.guest_id for document in documents if document.guest_id is not None}
    resident_ids = {document.resident_id for document in documents if document.resident_id is not None}

    bookings_by_guest: dict[UUID, list[Booking]] = {}
    if guest_ids:
        for booking in db.scalars(select(Booking).where(Booking.guest_id.in_(guest_ids))):
            bookings_by_guest.setdefault(booking.guest_id, []).append(booking)

    residents = {
        resident.id: resident
        for resident in db.scalars(select(Resident).where(Resident.id.in_(resident_ids)))
    } if resident_ids else {}

    due_for_deletion: list[OccupantDocument] = []
    for document in documents:
        if document.guest_id is not None:
            retention_deadline = _guest_retention_deadline(bookings_by_guest.get(document.guest_id, []))
        else:
            resident = residents.get(document.resident_id)
            retention_deadline = _resident_retention_deadline(resident) if resident is not None else None

        if retention_deadline is None:
            scheduled_deletion_at = None
        else:
            scheduled_deletion_at = retention_deadline + timedelta(days=settings.document_retention_grace_days)

        if document.retention_extension_until is not None:
            extension = _as_utc(document.retention_extension_until)
            if retention_deadline is not None and extension > retention_deadline:
                retention_deadline = extension
                scheduled_deletion_at = extension + timedelta(days=settings.document_retention_grace_days)

        if not _same_instant(document.retention_deadline, retention_deadline) or not _same_instant(
            document.scheduled_deletion_at, scheduled_deletion_at
        ):
            document.retention_notice_sent_at = None
        document.retention_deadline = retention_deadline
        document.scheduled_deletion_at = scheduled_deletion_at

        if (
            retention_deadline is not None
            and _as_utc(retention_deadline) <= current_time
            and document.retention_notice_sent_at is None
        ):
            document.retention_notice_sent_at = current_time

        if (
            scheduled_deletion_at is not None
            and _as_utc(scheduled_deletion_at) <= current_time
            and not document.legal_hold
        ):
            due_for_deletion.append(document)

    db.commit()
    if not due_for_deletion and not pending_deletes:
        return

    storage = create_document_storage()
    for document in pending_deletes:
        delete_document(
            db,
            document,
            storage,
            document.pending_delete_reason or "retention",
            current_time,
        )
    for document in due_for_deletion:
        delete_document(db, document, storage, "retention", current_time)


def recalculate_document_retention_job() -> None:
    db = SessionLocal()
    try:
        recalculate_document_retention(db)
    finally:
        db.close()
