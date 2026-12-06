from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class OccupantDocumentResponse(BaseModel):
    id: UUID
    property_id: UUID
    guest_id: UUID | None
    resident_id: UUID | None
    original_filename: str
    content_type: str
    file_size: int
    status: str
    uploaded_at: datetime
    retention_notice_sent_at: datetime | None
    retention_deadline: datetime | None
    scheduled_deletion_at: datetime | None
    legal_hold: bool
    retention_extension_until: datetime | None
    pending_delete_reason: str | None
    delete_attempts: int
    last_storage_error: str | None

    model_config = ConfigDict(from_attributes=True)


class OccupantDocumentRetentionUpdate(BaseModel):
    legal_hold: bool = False
    retention_extension_until: datetime | None = Field(default=None)


class OccupantDocumentUploadFailure(BaseModel):
    document_id: UUID
    filename: str
    message: str


class OccupantDocumentUploadResult(BaseModel):
    uploaded: list[OccupantDocumentResponse]
    failed: list[OccupantDocumentUploadFailure]


class OccupantDocumentNoticeResponse(BaseModel):
    document_id: UUID
    subject_type: Literal["guests", "residents"]
    subject_id: UUID
    subject_name: str
    original_filename: str
    scheduled_deletion_at: datetime
