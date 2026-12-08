import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class OccupantDocument(Base):
    """Metadata for a document stored in the owner's locally selected folder.

    `storage_key` is retained as the database column name for compatibility,
    but now contains a relative path inside the owner's PropertyManager folder.
    The document bytes are never uploaded to the API server.
    """

    __tablename__ = "occupant_documents"
    __table_args__ = (
        CheckConstraint(
            "(guest_id IS NOT NULL AND resident_id IS NULL) OR "
            "(guest_id IS NULL AND resident_id IS NOT NULL)",
            name="ck_occupant_document_single_subject",
        ),
        CheckConstraint(
            "status IN ('active', 'deleted', 'legacy')",
            name="ck_occupant_document_status",
        ),
        CheckConstraint("file_size > 0", name="ck_occupant_document_file_size"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    property_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("properties.id", ondelete="CASCADE"), index=True, nullable=False
    )
    guest_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("guests.id", ondelete="CASCADE"), index=True, nullable=True
    )
    resident_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("residents.id", ondelete="CASCADE"), index=True, nullable=True
    )
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    relative_path: Mapped[str] = mapped_column("storage_key", String(1024), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
