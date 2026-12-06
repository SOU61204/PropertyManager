"""Add secure occupant documents and deletion audit metadata."""

from alembic import op
import sqlalchemy as sa


revision = "20261207_010"
down_revision = "20261206_009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "occupant_documents",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("owner_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("property_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("guest_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("resident_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=100), nullable=False),
        sa.Column("file_size", sa.Integer(), nullable=False),
        sa.Column("storage_key", sa.String(length=1024), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("retention_notice_sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("retention_deadline", sa.DateTime(timezone=True), nullable=True),
        sa.Column("scheduled_deletion_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("legal_hold", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("retention_extension_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("pending_delete_reason", sa.String(length=50), nullable=True),
        sa.Column("delete_attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_storage_error", sa.String(length=255), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(
            "(guest_id IS NOT NULL AND resident_id IS NULL) OR "
            "(guest_id IS NULL AND resident_id IS NOT NULL)",
            name="ck_occupant_document_single_subject",
        ),
        sa.CheckConstraint(
            "status IN ('pending_upload', 'active', 'pending_delete')",
            name="ck_occupant_document_status",
        ),
        sa.CheckConstraint("file_size > 0", name="ck_occupant_document_file_size"),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["property_id"], ["properties.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["guest_id"], ["guests.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["resident_id"], ["residents.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_occupant_documents_owner_id", "occupant_documents", ["owner_id"])
    op.create_index("ix_occupant_documents_property_id", "occupant_documents", ["property_id"])
    op.create_index("ix_occupant_documents_guest_id", "occupant_documents", ["guest_id"])
    op.create_index("ix_occupant_documents_resident_id", "occupant_documents", ["resident_id"])
    op.create_index("ix_occupant_documents_status_scheduled", "occupant_documents", ["status", "scheduled_deletion_at"])

    op.create_table(
        "document_deletion_audits",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("owner_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("property_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reason", sa.String(length=50), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_document_deletion_audits_document_id", "document_deletion_audits", ["document_id"])
    op.create_index("ix_document_deletion_audits_owner_id", "document_deletion_audits", ["owner_id"])
    op.create_index("ix_document_deletion_audits_property_id", "document_deletion_audits", ["property_id"])


def downgrade() -> None:
    op.drop_table("document_deletion_audits")
    op.drop_table("occupant_documents")
