"""Strengthen core integrity rules and store booking amounts as decimals.

Revision ID: 20261205_005
Revises: 20261204_004
"""

from alembic import op
import sqlalchemy as sa

revision = "20261205_005"
down_revision = "20261204_004"
branch_labels = None
depends_on = None


def _count(statement: str) -> int:
    return op.get_bind().execute(sa.text(statement)).scalar_one()


def _drop_sqlite_booking_overlap_triggers() -> None:
    if op.get_bind().dialect.name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS bookings_no_overlap_update")
        op.execute("DROP TRIGGER IF EXISTS bookings_no_overlap_insert")


def _create_sqlite_booking_overlap_triggers() -> None:
    if op.get_bind().dialect.name != "sqlite":
        return
    op.execute(
        """
        CREATE TRIGGER bookings_no_overlap_insert
        BEFORE INSERT ON bookings
        WHEN NEW.status IN ('pending', 'confirmed', 'checked_in')
        AND EXISTS (
            SELECT 1 FROM bookings
            WHERE room_id = NEW.room_id
              AND status IN ('pending', 'confirmed', 'checked_in')
              AND check_in < NEW.check_out
              AND check_out > NEW.check_in
        )
        BEGIN
            SELECT RAISE(ABORT, 'booking overlaps an existing reservation');
        END
        """
    )
    op.execute(
        """
        CREATE TRIGGER bookings_no_overlap_update
        BEFORE UPDATE OF room_id, check_in, check_out, status ON bookings
        WHEN NEW.status IN ('pending', 'confirmed', 'checked_in')
        AND EXISTS (
            SELECT 1 FROM bookings
            WHERE id != NEW.id
              AND room_id = NEW.room_id
              AND status IN ('pending', 'confirmed', 'checked_in')
              AND check_in < NEW.check_out
              AND check_out > NEW.check_in
        )
        BEGIN
            SELECT RAISE(ABORT, 'booking overlaps an existing reservation');
        END
        """
    )


def upgrade() -> None:
    if _count(
        "SELECT count(*) FROM bookings "
        "WHERE status NOT IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled')"
    ):
        raise RuntimeError("Resolve invalid booking statuses before applying revision 20261205_005")
    if _count(
        "SELECT count(*) FROM residents "
        "WHERE agreement_status NOT IN ('draft', 'confirmed', 'moved_in', 'moved_out', 'cancelled')"
    ):
        raise RuntimeError("Resolve invalid resident statuses before applying revision 20261205_005")
    if _count(
        "SELECT count(*) FROM residents "
        "WHERE occupancy_end IS NOT NULL AND occupancy_end <= occupancy_start"
    ):
        raise RuntimeError(
            "Resolve zero-length or invalid resident allocations before applying the exclusive-end date rule"
        )
    if _count(
        "SELECT count(*) FROM ("
        "SELECT property_id, lower(name) FROM room_types "
        "GROUP BY property_id, lower(name) HAVING count(*) > 1"
        ") AS duplicate_room_types"
    ):
        raise RuntimeError("Resolve case-insensitive duplicate room-type names before upgrading")
    if _count(
        "SELECT count(*) FROM bookings WHERE total_amount < 0 OR advance_payment < 0"
    ):
        raise RuntimeError("Resolve negative booking amounts before applying revision 20261205_005")

    _drop_sqlite_booking_overlap_triggers()
    with op.batch_alter_table("bookings") as batch:
        batch.alter_column(
            "total_amount",
            existing_type=sa.Integer(),
            type_=sa.Numeric(12, 2),
            existing_nullable=False,
        )
        batch.alter_column(
            "advance_payment",
            existing_type=sa.Integer(),
            type_=sa.Numeric(12, 2),
            existing_nullable=False,
        )
        batch.create_check_constraint(
            "ck_booking_status",
            "status IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled')",
        )
        batch.create_check_constraint(
            "ck_booking_amounts_nonnegative",
            "total_amount >= 0 AND advance_payment >= 0",
        )

    # Existing databases may not have the original date constraint.
    # Drop it only when it actually exists.
    resident_checks = {
        constraint.get("name")
        for constraint in sa.inspect(op.get_bind()).get_check_constraints("residents")
    }

    with op.batch_alter_table("residents") as batch:
        if "ck_resident_dates" in resident_checks:
            batch.drop_constraint("ck_resident_dates", type_="check")

        batch.create_check_constraint(
            "ck_resident_dates",
            "occupancy_end IS NULL OR occupancy_end > occupancy_start",
        )
        batch.create_check_constraint(
            "ck_resident_status",
            "agreement_status IN ('draft', 'confirmed', 'moved_in', 'moved_out', 'cancelled')",
        )

    with op.batch_alter_table("room_types") as batch:
        batch.drop_constraint("uq_room_type_property_name", type_="unique")

    op.create_index(
        "uq_room_type_property_name_ci",
        "room_types",
        ["property_id", sa.text("lower(name)")],
        unique=True,
    )
    _create_sqlite_booking_overlap_triggers()


def downgrade() -> None:
    if _count(
        "SELECT count(*) FROM bookings "
        "WHERE total_amount != CAST(total_amount AS INTEGER) "
        "OR advance_payment != CAST(advance_payment AS INTEGER)"
    ):
        raise RuntimeError("Cannot downgrade booking amounts while fractional values exist")

    op.drop_index("uq_room_type_property_name_ci", table_name="room_types")
    with op.batch_alter_table("room_types") as batch:
        batch.create_unique_constraint("uq_room_type_property_name", ["property_id", "name"])

    with op.batch_alter_table("residents") as batch:
        batch.drop_constraint("ck_resident_status", type_="check")
        batch.drop_constraint("ck_resident_dates", type_="check")
        batch.create_check_constraint(
            "ck_resident_dates",
            "occupancy_end IS NULL OR occupancy_end >= occupancy_start",
        )

    _drop_sqlite_booking_overlap_triggers()
    with op.batch_alter_table("bookings") as batch:
        batch.drop_constraint("ck_booking_amounts_nonnegative", type_="check")
        batch.drop_constraint("ck_booking_status", type_="check")
        batch.alter_column(
            "total_amount",
            existing_type=sa.Numeric(12, 2),
            type_=sa.Integer(),
            existing_nullable=False,
        )
        batch.alter_column(
            "advance_payment",
            existing_type=sa.Numeric(12, 2),
            type_=sa.Integer(),
            existing_nullable=False,
        )
    _create_sqlite_booking_overlap_triggers()
