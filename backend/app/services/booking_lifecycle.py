from datetime import date

from sqlalchemy import func, update
from sqlalchemy.orm import Session

from app.models.occupancy import Booking

ACTIVE_BOOKING_STATUSES = ("pending", "confirmed", "checked_in")


def update_due_booking_statuses(db: Session, today: date | None = None) -> int:
    operating_date = today or date.today()
    check_ins = db.execute(
        update(Booking)
        .where(
            Booking.status.in_(("pending", "confirmed")),
            Booking.check_in <= operating_date,
            Booking.check_out > operating_date,
        )
        .values(status="checked_in")
    )
    check_outs = db.execute(
        update(Booking)
        .where(
            Booking.status.in_(ACTIVE_BOOKING_STATUSES),
            Booking.check_out <= operating_date,
        )
        .values(status="checked_out", checked_out_at=func.now())
    )
    db.commit()
    return (check_ins.rowcount or 0) + (check_outs.rowcount or 0)


def update_due_booking_statuses_job() -> None:
    from app.core.database import SessionLocal

    db = SessionLocal()
    try:
        update_due_booking_statuses(db)
    finally:
        db.close()
