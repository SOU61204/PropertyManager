from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel


class RevenueBreakdownItem(BaseModel):
    category: str
    category_id: UUID | None
    generated_revenue: Decimal
    ideal_revenue: Decimal | None
    active_rooms: int | None = None
    active_capacity: int | None = None
    missing_rooms: int = 0


class RevenueTrendPoint(BaseModel):
    label: str
    year: int
    month: int | None
    generated_revenue: Decimal
    ideal_revenue: Decimal | None


class RevenueResponse(BaseModel):
    property_type: Literal["hotel", "pg", "apartment"]
    year: int
    month: int | None
    period_label: str
    generated_revenue: Decimal
    ideal_revenue: Decimal | None
    achievement_percentage: Decimal | None
    ideal_revenue_complete: bool
    missing_price_items: list[str]
    generated_revenue_basis: str
    breakdown: list[RevenueBreakdownItem]
    trend: list[RevenueTrendPoint]
