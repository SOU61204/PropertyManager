from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field


class PropertyBase(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    property_type: Literal["hotel", "apartment", "pg"]
    address: str = Field(min_length=1, max_length=255)
    city: str = Field(min_length=1, max_length=100)
    state: str = Field(min_length=1, max_length=100)
    country: str = Field(min_length=1, max_length=100)
    postal_code: str = Field(min_length=1, max_length=20)
    contact_number: str = Field(min_length=1, max_length=30)
    email: EmailStr | None = None
    description: str | None = None
    image_url: str | None = Field(default=None, max_length=2048)


class PropertyCreate(PropertyBase):
    pass


class PropertyUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    property_type: Literal["hotel", "apartment", "pg"] | None = None
    address: str | None = Field(default=None, min_length=1, max_length=255)
    city: str | None = Field(default=None, min_length=1, max_length=100)
    state: str | None = Field(default=None, min_length=1, max_length=100)
    country: str | None = Field(default=None, min_length=1, max_length=100)
    postal_code: str | None = Field(default=None, min_length=1, max_length=20)
    contact_number: str | None = Field(default=None, min_length=1, max_length=30)
    email: EmailStr | None = None
    description: str | None = None
    image_url: str | None = Field(default=None, max_length=2048)


class PropertyResponse(PropertyBase):
    id: UUID
    is_active: bool
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}
