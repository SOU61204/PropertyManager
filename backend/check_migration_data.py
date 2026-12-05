from app.core.database import engine
from sqlalchemy import text

checks = {
    "invalid_booking_statuses": """
        SELECT COUNT(*) FROM bookings
        WHERE status NOT IN (
            'pending', 'confirmed', 'checked_in',
            'checked_out', 'cancelled'
        )
    """,
    "invalid_resident_statuses": """
        SELECT COUNT(*) FROM residents
        WHERE agreement_status NOT IN (
            'draft', 'confirmed', 'moved_in',
            'moved_out', 'cancelled'
        )
    """,
    "invalid_resident_dates": """
        SELECT COUNT(*) FROM residents
        WHERE occupancy_end IS NOT NULL
        AND occupancy_end <= occupancy_start
    """,
    "negative_booking_amounts": """
        SELECT COUNT(*) FROM bookings
        WHERE total_amount < 0 OR advance_payment < 0
    """,
    "duplicate_room_type_names": """
        SELECT COUNT(*) FROM (
            SELECT property_id
            FROM room_types
            GROUP BY property_id, lower(name)
            HAVING COUNT(*) > 1
        )
    """
}

with engine.connect() as connection:
    for name, query in checks.items():
        print(f"{name}: {connection.execute(text(query)).scalar()}")
