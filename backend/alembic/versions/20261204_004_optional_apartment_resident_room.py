"""Allow apartment residents without room assignments

Revision ID: 20261204_004
Revises: 20261204_003
"""

from alembic import op
import sqlalchemy as sa

revision = "20261204_004"
down_revision = "20261204_003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("residents") as batch_op:
        batch_op.alter_column(
            "room_id",
            existing_type=sa.Uuid(),
            nullable=True,
        )


def downgrade() -> None:
    connection = op.get_bind()
    unassigned_residents = connection.execute(
        sa.text("SELECT count(*) FROM residents WHERE room_id IS NULL")
    ).scalar_one()
    if unassigned_residents:
        raise RuntimeError("Assign room IDs to apartment residents before downgrading this migration")
    with op.batch_alter_table("residents") as batch_op:
        batch_op.alter_column(
            "room_id",
            existing_type=sa.Uuid(),
            nullable=False,
        )
