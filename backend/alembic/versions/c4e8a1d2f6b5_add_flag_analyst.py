"""add flag analyst

Revision ID: c4e8a1d2f6b5
Revises: b7d2e4f1a9c3
Create Date: 2026-12-04 12:00:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "c4e8a1d2f6b5"
down_revision: Union[str, Sequence[str], None] = "b7d2e4f1a9c3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "conflict_flags",
        sa.Column(
            "analyst", sa.String(length=40), server_default="rules", nullable=False
        ),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("conflict_flags", "analyst")
