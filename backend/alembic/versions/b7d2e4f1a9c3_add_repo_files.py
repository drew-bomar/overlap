"""add repo files

Revision ID: b7d2e4f1a9c3
Revises: 049035148cbe
Create Date: 2026-12-03 18:00:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "b7d2e4f1a9c3"
down_revision: Union[str, Sequence[str], None] = "049035148cbe"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "repos",
        sa.Column("files", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "repos",
        sa.Column("files_updated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("repos", "files_updated_at")
    op.drop_column("repos", "files")
