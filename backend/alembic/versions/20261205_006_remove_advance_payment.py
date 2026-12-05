"""Remove advance payment from bookings.

Revision ID: 20261205_006
Revises: 20261205_005
"""

from alembic import op
import sqlalchemy as sa

revision = "20261205_006"
down_revision = "20261205_005"
branch_labels = None
depends_on = None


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
    _drop_sqlite_booking_overlap_triggers()
    with op.batch_alter_table("bookings") as batch:
        batch.drop_constraint("ck_booking_amounts_nonnegative", type_="check")
        batch.drop_column("advance_payment")
        batch.create_check_constraint("ck_booking_amounts_nonnegative", "total_amount >= 0")
    _create_sqlite_booking_overlap_triggers()


def downgrade() -> None:
    _drop_sqlite_booking_overlap_triggers()
    with op.batch_alter_table("bookings") as batch:
        batch.drop_constraint("ck_booking_amounts_nonnegative", type_="check")
        batch.add_column(
            sa.Column("advance_payment", sa.Numeric(12, 2), nullable=False, server_default=sa.text("0.00"))
        )
        batch.create_check_constraint(
            "ck_booking_amounts_nonnegative",
            "total_amount >= 0 AND advance_payment >= 0",
        )
    _create_sqlite_booking_overlap_triggers()
