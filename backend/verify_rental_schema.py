from app.core.database import engine
from sqlalchemy import inspect, text

inspector = inspect(engine)

print("PROPERTY COLUMNS:")
print([c["name"] for c in inspector.get_columns("properties")])

print("\nROOM TYPE COLUMNS:")
print([c["name"] for c in inspector.get_columns("room_types")])

print("\nPROPERTY CHECKS:")
print(inspector.get_check_constraints("properties"))

print("\nROOM TYPE CHECKS:")
print(inspector.get_check_constraints("room_types"))

with engine.connect() as conn:
    triggers = conn.execute(
        text("""
            SELECT name
            FROM sqlite_master
            WHERE type = 'trigger'
              AND tbl_name IN ('properties', 'room_types')
        """)
    ).all()

    print("\nRENTAL TRIGGERS:")
    print(triggers)

    tables = [
        "users", "properties", "room_types", "rooms",
        "guests", "bookings", "residents"
    ]

    print("\nRECORD COUNTS:")
    for table in tables:
        count = conn.execute(
            text(f"SELECT COUNT(*) FROM {table}")
        ).scalar_one()
        print(f"{table}: {count}")
