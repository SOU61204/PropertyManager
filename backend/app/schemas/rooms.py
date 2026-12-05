from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field


class RoomTypeCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    max_occupancy: int = Field(ge=1)
    default_price: Decimal | None = Field(default=None, ge=Decimal("0"))
    description: str | None = None
    amenities: str | None = None


class RoomTypeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    max_occupancy: int | None = Field(default=None, ge=1)
    default_price: Decimal | None = Field(default=None, ge=Decimal("0"))
    monthly_rent: Decimal | None = Field(
        default=None,
        ge=Decimal("0"),
        max_digits=12,
        decimal_places=2,
    )
    description: str | None = None
    amenities: str | None = None
    is_active: bool | None = None


class RoomTypeResponse(BaseModel):
    id: UUID
    property_id: UUID
    name: str
    max_occupancy: int
    default_price: Decimal | None
    monthly_rent: Decimal | None
    description: str | None
    amenities: str | None
    is_active: bool
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class RoomCreate(BaseModel):
    identifier: str = Field(min_length=1, max_length=100)
    room_type_id: UUID
    capacity: int = Field(ge=1)
    floor_or_building: str | None = Field(default=None, max_length=255)
    description: str | None = None
    custom_price: Decimal | None = Field(default=None, ge=Decimal("0"))


class BulkRoomCreate(BaseModel):
    identifiers: list[str] = Field(min_length=1)
    room_type_id: UUID
    capacity: int = Field(ge=1)
    floor_or_building: str | None = Field(default=None, max_length=255)
    description: str | None = None
    custom_price: Decimal | None = Field(default=None, ge=Decimal("0"))


class RoomUpdate(BaseModel):
    identifier: str | None = Field(default=None, min_length=1, max_length=100)
    room_type_id: UUID | None = None
    capacity: int | None = Field(default=None, ge=1)
    floor_or_building: str | None = Field(default=None, max_length=255)
    description: str | None = None
    custom_price: Decimal | None = Field(default=None, ge=Decimal("0"))


class RoomResponse(BaseModel):
    id: UUID
    property_id: UUID
    room_type_id: UUID
    identifier: str
    capacity: int
    floor_or_building: str | None
    description: str | None
    custom_price: float | None
    is_active: bool
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}
