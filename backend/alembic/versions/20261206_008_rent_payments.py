"""Add resident monthly rent payments.

Revision ID: 20261206_008
Revises: 20261206_007
"""

from alembic import op
import sqlalchemy as sa


revision = "20261206_008"
down_revision = "20261206_007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("rent_payments"):
        op.create_table(
            "rent_payments",
            sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("property_id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("resident_id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("year", sa.Integer(), nullable=False),
            sa.Column("month", sa.Integer(), nullable=False),
            sa.Column("rent_amount", sa.Numeric(12, 2), nullable=True),
            sa.Column("rent_due_day", sa.Integer(), nullable=True),
            sa.Column("status", sa.String(length=20), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
            sa.CheckConstraint("year >= 1", name="ck_rent_payment_year"),
            sa.CheckConstraint("month >= 1 AND month <= 12", name="ck_rent_payment_month"),
            sa.CheckConstraint(
                "rent_amount IS NULL OR rent_amount >= 0",
                name="ck_rent_payment_amount",
            ),
            sa.CheckConstraint(
                "rent_due_day IS NULL OR rent_due_day IN (1, 5, 10, 15)",
                name="ck_rent_payment_due_day",
            ),
            sa.CheckConstraint(
                "status IN ('due', 'overdue', 'paid', 'waived')",
                name="ck_rent_payment_status",
            ),
            sa.ForeignKeyConstraint(["property_id"], ["properties.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["resident_id"], ["residents.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("resident_id", "year", "month", name="uq_rent_payment_resident_period"),
        )

    indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes("rent_payments")}
    if "ix_rent_payments_property_id" not in indexes:
        op.create_index("ix_rent_payments_property_id", "rent_payments", ["property_id"])
    if "ix_rent_payments_resident_id" not in indexes:
        op.create_index("ix_rent_payments_resident_id", "rent_payments", ["resident_id"])


def downgrade() -> None:
    op.drop_index("ix_rent_payments_resident_id", table_name="rent_payments")
    op.drop_index("ix_rent_payments_property_id", table_name="rent_payments")
    op.drop_table("rent_payments")
