from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


DocumentStatus = Literal["active", "deleted", "legacy"]


class OccupantDocumentCreate(BaseModel):
    guest_id: UUID | None = None
    resident_id: UUID | None = None
    original_filename: str = Field(min_length=1, max_length=255)
    content_type: Literal["application/pdf", "image/jpeg", "image/png"]
    file_size: int = Field(gt=0, le=5 * 1024 * 1024)
    relative_path: str = Field(min_length=1, max_length=1024)

    @model_validator(mode="after")
    def validate_subject_and_path(self):
        if (self.guest_id is None) == (self.resident_id is None):
            raise ValueError("Exactly one guest_id or resident_id must be provided")
        if "\\" in self.relative_path:
            raise ValueError("Invalid relative document path")
        path = self.relative_path
        parts = path.split("/")
        if path.startswith("/") or any(part in {"", ".", ".."} for part in parts):
            raise ValueError("Invalid relative document path")
        extension = self.original_filename.rsplit(".", 1)[-1].lower() if "." in self.original_filename else ""
        allowed = {
            "application/pdf": {"pdf"},
            "image/jpeg": {"jpg", "jpeg"},
            "image/png": {"png"},
        }
        if extension not in allowed[self.content_type]:
            raise ValueError("File extension does not match the document type")
        return self


class OccupantDocumentResponse(BaseModel):
    id: UUID
    owner_id: UUID
    property_id: UUID
    guest_id: UUID | None
    resident_id: UUID | None
    original_filename: str
    content_type: str
    file_size: int
    relative_path: str
    status: DocumentStatus
    uploaded_at: datetime
    retention_deadline: date | None = None

    model_config = ConfigDict(from_attributes=True)
