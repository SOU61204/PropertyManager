"""Room types and rooms

Revision ID: 20261204_002
Revises: 20261204_001
"""

from alembic import op
import sqlalchemy as sa

revision = "20261204_002"
down_revision = "20261204_001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "room_types",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("property_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("max_occupancy", sa.Integer(), nullable=False),
        sa.Column("default_price", sa.Numeric(precision=12, scale=2), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("amenities", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.CheckConstraint("max_occupancy >= 1", name="ck_room_type_max_occupancy"),
        sa.CheckConstraint("default_price IS NULL OR default_price >= 0", name="ck_room_type_default_price"),
        sa.ForeignKeyConstraint(["property_id"], ["properties.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("property_id", "name", name="uq_room_type_property_name"),
    )
    op.create_index("ix_room_types_property_id", "room_types", ["property_id"], unique=False)

    op.create_table(
        "rooms",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("property_id", sa.Uuid(), nullable=False),
        sa.Column("room_type_id", sa.Uuid(), nullable=False),
        sa.Column("identifier", sa.String(length=100), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("floor_or_building", sa.String(length=255), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("custom_price", sa.Numeric(precision=12, scale=2), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.CheckConstraint("capacity >= 1", name="ck_room_capacity"),
        sa.CheckConstraint("custom_price IS NULL OR custom_price >= 0", name="ck_room_custom_price"),
        sa.ForeignKeyConstraint(["property_id"], ["properties.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["room_type_id"], ["room_types.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("property_id", "identifier", name="uq_room_property_identifier"),
    )
    op.create_index("ix_rooms_property_id", "rooms", ["property_id"], unique=False)
    op.create_index("ix_rooms_room_type_id", "rooms", ["room_type_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_rooms_room_type_id", table_name="rooms")
    op.drop_index("ix_rooms_property_id", table_name="rooms")
    op.drop_table("rooms")
    op.drop_index("ix_room_types_property_id", table_name="room_types")
    op.drop_table("room_types")
