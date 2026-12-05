
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


RentDueDay = Literal[1, 5, 10, 15]


class RentalAgreementUpdate(BaseModel):
    rent_due_day: RentDueDay | None = None
    apartment_monthly_rent: Decimal | None = Field(
        default=None,
        ge=Decimal("0"),
        max_digits=12,
        decimal_places=2,
    )


class RentalRoomTypeResponse(BaseModel):
    id: UUID
    name: str
    monthly_rent: Decimal | None

    model_config = {"from_attributes": True}



class RentalAgreementResponse(BaseModel):
    property_id: UUID
    property_type: Literal["pg", "apartment"]
    rent_due_day: RentDueDay | None
    apartment_monthly_rent: Decimal | None = None
    room_types: list["RentalRoomTypeResponse"] = Field(default_factory=list)
