
"""Add property rental agreement settings.

Revision ID: 20261206_007
Revises: 20261205_006
"""

from alembic import op
import sqlalchemy as sa


revision = "20261206_007"
down_revision = "20261205_006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Add property-wide rental settings.
    op.add_column(
        "properties",
        sa.Column("rent_due_day", sa.Integer(), nullable=True),
    )

    op.add_column(
        "properties",
        sa.Column("apartment_monthly_rent", sa.Numeric(12, 2), nullable=True),
    )

    # Add PG room-type-specific monthly rent.
    op.add_column(
        "room_types",
        sa.Column("monthly_rent", sa.Numeric(12, 2), nullable=True),
    )

    if op.get_bind().dialect.name == "sqlite":
        # SQLite does not support adding CHECK constraints directly
        # to an existing table. Use triggers instead.
        op.execute(
            """
            CREATE TRIGGER validate_property_rent_insert
            BEFORE INSERT ON properties
            WHEN
                (NEW.rent_due_day IS NOT NULL
                 AND NEW.rent_due_day NOT IN (1, 5, 10, 15))
                OR
                (NEW.apartment_monthly_rent IS NOT NULL
                 AND NEW.apartment_monthly_rent < 0)
            BEGIN
                SELECT RAISE(ABORT, 'Invalid property rental settings');
            END;
            """
        )

        op.execute(
            """
            CREATE TRIGGER validate_property_rent_update
            BEFORE UPDATE OF rent_due_day, apartment_monthly_rent ON properties
            WHEN
                (NEW.rent_due_day IS NOT NULL
                 AND NEW.rent_due_day NOT IN (1, 5, 10, 15))
                OR
                (NEW.apartment_monthly_rent IS NOT NULL
                 AND NEW.apartment_monthly_rent < 0)
            BEGIN
                SELECT RAISE(ABORT, 'Invalid property rental settings');
            END;
            """
        )

        op.execute(
            """
            CREATE TRIGGER validate_room_type_rent_insert
            BEFORE INSERT ON room_types
            WHEN NEW.monthly_rent IS NOT NULL AND NEW.monthly_rent < 0
            BEGIN
                SELECT RAISE(ABORT, 'Monthly rent cannot be negative');
            END;
            """
        )

        op.execute(
            """
            CREATE TRIGGER validate_room_type_rent_update
            BEFORE UPDATE OF monthly_rent ON room_types
            WHEN NEW.monthly_rent IS NOT NULL AND NEW.monthly_rent < 0
            BEGIN
                SELECT RAISE(ABORT, 'Monthly rent cannot be negative');
            END;
            """
        )

    else:
        # PostgreSQL database constraints.
        op.create_check_constraint(
            "ck_property_rent_due_day",
            "properties",
            "rent_due_day IS NULL OR rent_due_day IN (1, 5, 10, 15)",
        )

        op.create_check_constraint(
            "ck_property_apartment_monthly_rent",
            "properties",
            "apartment_monthly_rent IS NULL OR apartment_monthly_rent >= 0",
        )

        op.create_check_constraint(
            "ck_room_type_monthly_rent_nonnegative",
            "room_types",
            "monthly_rent IS NULL OR monthly_rent >= 0",
        )


def downgrade() -> None:
    if op.get_bind().dialect.name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS validate_property_rent_insert")
        op.execute("DROP TRIGGER IF EXISTS validate_property_rent_update")
        op.execute("DROP TRIGGER IF EXISTS validate_room_type_rent_insert")
        op.execute("DROP TRIGGER IF EXISTS validate_room_type_rent_update")

    else:
        op.drop_constraint(
            "ck_room_type_monthly_rent_nonnegative",
            "room_types",
            type_="check",
        )
        op.drop_constraint(
            "ck_property_apartment_monthly_rent",
            "properties",
            type_="check",
        )
        op.drop_constraint(
            "ck_property_rent_due_day",
            "properties",
            type_="check",
        )

    op.drop_column("room_types", "monthly_rent")
    op.drop_column("properties", "apartment_monthly_rent")
    op.drop_column("properties", "rent_due_day")
