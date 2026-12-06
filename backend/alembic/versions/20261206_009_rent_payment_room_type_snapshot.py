"""Snapshot PG room type on rent payments.

Revision ID: 20261206_009
Revises: 20261206_008
"""

from alembic import op
import sqlalchemy as sa


revision = "20261206_009"
down_revision = "20261206_008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("rent_payments") as batch:
        batch.add_column(sa.Column("room_type_id", sa.Uuid(as_uuid=True), nullable=True))
        batch.add_column(sa.Column("room_type_name", sa.String(length=255), nullable=True))
        batch.create_foreign_key(
            "fk_rent_payment_room_type",
            "room_types",
            ["room_type_id"],
            ["id"],
            ondelete="SET NULL",
        )
    op.create_index(
        "ix_rent_payments_room_type_id",
        "rent_payments",
        ["room_type_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_rent_payments_room_type_id", table_name="rent_payments")
    with op.batch_alter_table("rent_payments") as batch:
        batch.drop_constraint("fk_rent_payment_room_type", type_="foreignkey")
        batch.drop_column("room_type_name")
        batch.drop_column("room_type_id")
