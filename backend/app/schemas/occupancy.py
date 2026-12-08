from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator

BookingStatus = Literal["pending", "confirmed", "checked_in", "checked_out", "cancelled"]
ResidentCreateStatus = Literal["draft", "confirmed"]
RentPaymentStatus = Literal["due", "overdue", "paid", "waived"]


class GuestCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=255)
    phone_number: str = Field(min_length=1, max_length=30)
    email: EmailStr | None = None
    identification_details: str | None = None


class GuestResponse(GuestCreate):
    id: UUID
    property_id: UUID
    created_at: datetime
    model_config = {"from_attributes": True}


class BookingCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    guest_id: UUID | None = None
    guest_name: str | None = Field(default=None, min_length=1, max_length=255)
    guest_phone_number: str | None = Field(default=None, min_length=1, max_length=30)
    room_id: UUID
    check_in: date
    check_out: date
    number_of_guests: int = Field(ge=1)
    total_amount: Decimal = Field(ge=Decimal("0"), max_digits=12, decimal_places=2)
    special_requests: str | None = None

    @model_validator(mode="after")
    def validate_dates(self):
        if self.check_out <= self.check_in:
            raise ValueError("check_out must be after check_in")
        if self.guest_name is not None:
            self.guest_name = self.guest_name.strip()
        if self.guest_phone_number is not None:
            self.guest_phone_number = self.guest_phone_number.strip()
        if self.guest_id is None and (not self.guest_name or not self.guest_phone_number):
            raise ValueError("guest_name and guest_phone_number are required when guest_id is not provided")
        if (self.guest_name is None) != (self.guest_phone_number is None):
            raise ValueError("guest_name and guest_phone_number must be provided together")
        return self


class BookingUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    guest_id: UUID | None = None
    room_id: UUID | None = None
    check_in: date | None = None
    check_out: date | None = None
    number_of_guests: int | None = Field(default=None, ge=1)
    total_amount: Decimal | None = Field(default=None, ge=Decimal("0"), max_digits=12, decimal_places=2)
    status: BookingStatus | None = None
    special_requests: str | None = None


class BookingResponse(BaseModel):
    id: UUID
    property_id: UUID
    room_id: UUID
    guest_id: UUID
    check_in: date
    check_out: date
    checked_out_at: datetime | None = None
    cancelled_at: datetime | None = None
    number_of_guests: int
    total_amount: Decimal
    status: str
    special_requests: str | None
    created_at: datetime
    model_config = {"from_attributes": True}


class ResidentCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=255)
    phone_number: str = Field(min_length=1, max_length=30)
    email: EmailStr | None = None
    emergency_contact: str | None = None
    room_id: UUID | None = None
    occupancy_start: date
    occupancy_end: date | None = None
    agreement_status: ResidentCreateStatus = "confirmed"

    @model_validator(mode="after")
    def validate_occupancy_dates(self):
        if self.occupancy_end is not None and self.occupancy_end <= self.occupancy_start:
            raise ValueError("occupancy_end must be after occupancy_start")
        return self


class ResidentUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=255)
    phone_number: str | None = Field(default=None, min_length=1, max_length=30)
    email: EmailStr | None = None
    emergency_contact: str | None = None
    room_id: UUID | None = None
    occupancy_start: date | None = None


class ResidentResponse(BaseModel):
    id: UUID
    property_id: UUID
    room_id: UUID | None
    full_name: str
    phone_number: str
    email: str | None
    emergency_contact: str | None
    occupancy_start: date
    occupancy_end: date | None
    agreement_status: str
    is_active: bool
    created_at: datetime
    model_config = {"from_attributes": True}


class RentPaymentResponse(BaseModel):
    id: UUID
    resident_id: UUID
    room_type_id: UUID | None
    room_type_name: str | None
    year: int
    month: int
    rent_amount: Decimal | None
    status: RentPaymentStatus

    model_config = {"from_attributes": True}


class RentPaymentStatusUpdate(BaseModel):
    status: Literal["paid", "waived"]
