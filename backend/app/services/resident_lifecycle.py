from datetime import date

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.models.occupancy import Resident
from app.models.property import Property


def move_in_due_residents(db: Session, today: date | None = None) -> int:
    operating_date = today or date.today()
    result = db.execute(
        update(Resident)
        .where(
            Resident.property_id.in_(
                select(Property.id).where(
                    Property.property_type == "pg",
                )
            ),
            Resident.is_active.is_(True),
            Resident.agreement_status.in_(("draft", "confirmed")),
            Resident.occupancy_start <= operating_date,
            or_(Resident.occupancy_end.is_(None), Resident.occupancy_end > operating_date),
        )
        .values(agreement_status="moved_in")
    )
    db.commit()
    return result.rowcount or 0


def move_in_due_residents_job() -> None:
    from app.core.database import SessionLocal

    db = SessionLocal()
    try:
        move_in_due_residents(db)
    finally:
        db.close()
