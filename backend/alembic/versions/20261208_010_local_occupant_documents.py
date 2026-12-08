"""Switch occupant documents to owner-selected local folders.

Revision ID: 20261208_010
Revises: 20261206_009
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "20261208_010"
down_revision = "20261206_009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = inspect(bind)
    tables = set(inspector.get_table_names())

    if "occupant_documents" not in tables:
        op.create_table(
            "occupant_documents",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
            sa.Column("owner_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("property_id", sa.Uuid(as_uuid=True), sa.ForeignKey("properties.id", ondelete="CASCADE"), nullable=False),
            sa.Column("guest_id", sa.Uuid(as_uuid=True), sa.ForeignKey("guests.id", ondelete="CASCADE"), nullable=True),
            sa.Column("resident_id", sa.Uuid(as_uuid=True), sa.ForeignKey("residents.id", ondelete="CASCADE"), nullable=True),
            sa.Column("original_filename", sa.String(255), nullable=False),
            sa.Column("content_type", sa.String(100), nullable=False),
            sa.Column("file_size", sa.Integer(), nullable=False),
            sa.Column("storage_key", sa.String(1024), nullable=False),
            sa.Column("status", sa.String(20), nullable=False, server_default="active"),
            sa.Column("uploaded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.CheckConstraint(
                "(guest_id IS NOT NULL AND resident_id IS NULL) OR (guest_id IS NULL AND resident_id IS NOT NULL)",
                name="ck_occupant_document_single_subject",
            ),
            sa.CheckConstraint("status IN ('active', 'deleted', 'legacy')", name="ck_occupant_document_status"),
            sa.CheckConstraint("file_size > 0", name="ck_occupant_document_file_size"),
        )
    else:
        columns = {column["name"] for column in inspector.get_columns("occupant_documents")}
        constraints = {item.get("name") for item in inspector.get_check_constraints("occupant_documents")}
        legacy_schema = any(name in columns for name in (
            "retention_notice_sent_at", "retention_deadline", "scheduled_deletion_at",
            "legal_hold", "retention_extension_until", "pending_delete_reason",
            "delete_attempts", "last_storage_error", "updated_at",
        ))
        with op.batch_alter_table("occupant_documents") as batch:
            if "ck_occupant_document_status" in constraints:
                batch.drop_constraint("ck_occupant_document_status", type_="check")
            for old_column in (
                "retention_notice_sent_at",
                "retention_deadline",
                "scheduled_deletion_at",
                "legal_hold",
                "retention_extension_until",
                "pending_delete_reason",
                "delete_attempts",
                "last_storage_error",
                "updated_at",
            ):
                if old_column in columns:
                    batch.drop_column(old_column)
        # Old documents were stored on the API server, not in the owner's local
        # folder. Keep their records and mark them as legacy rather than claiming
        # they are available in the newly selected local folder.
        if legacy_schema:
            op.execute("UPDATE occupant_documents SET status = 'legacy' WHERE status <> 'deleted'")
        with op.batch_alter_table("occupant_documents") as batch:
            batch.create_check_constraint(
                "ck_occupant_document_status",
                "status IN ('active', 'deleted', 'legacy')",
            )

    inspector = inspect(bind)
    indexes = {item["name"] for item in inspector.get_indexes("occupant_documents")}
    for column in ("owner_id", "property_id", "guest_id", "resident_id"):
        index_name = f"ix_occupant_documents_{column}"
        if index_name not in indexes:
            op.create_index(index_name, "occupant_documents", [column])

    if "document_deletion_audits" in tables:
        op.drop_table("document_deletion_audits")

    booking_columns = {column["name"] for column in inspect(bind).get_columns("bookings")}
    if "checked_out_at" not in booking_columns:
        op.add_column("bookings", sa.Column("checked_out_at", sa.DateTime(timezone=True), nullable=True))
    if "cancelled_at" not in booking_columns:
        op.add_column("bookings", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    # The previous schema included server-storage retention workflow columns.
    # A destructive downgrade could not restore their original values, so this
    # migration intentionally has no automatic downgrade path.
    raise RuntimeError("This migration cannot be downgraded automatically without losing local-document state.")
