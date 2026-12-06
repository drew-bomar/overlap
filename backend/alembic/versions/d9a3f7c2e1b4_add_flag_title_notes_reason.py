"""add flag title, file notes, closed reason

Revision ID: d9a3f7c2e1b4
Revises: c4e8a1d2f6b5
Create Date: 2026-12-06 12:00:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "d9a3f7c2e1b4"
down_revision: Union[str, Sequence[str], None] = "c4e8a1d2f6b5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "conflict_flags", sa.Column("title", sa.String(length=80), nullable=True)
    )
    op.add_column(
        "conflict_flags",
        sa.Column(
            "file_notes",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default="{}",
            nullable=False,
        ),
    )
    op.add_column(
        "conflict_flags",
        sa.Column("closed_reason", sa.String(length=20), nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("conflict_flags", "closed_reason")
    op.drop_column("conflict_flags", "file_notes")
    op.drop_column("conflict_flags", "title")
