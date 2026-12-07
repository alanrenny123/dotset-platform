"""Post-launch commit/PR format compliance tracker (Feature 4 — advisory)

Adds ``cohorts.compliance_cutoff_at`` — the launch boundary after which
merged PRs are scored on declaring a curriculum task ID in their title or
commit messages. Existing cohorts get ``NULL``, meaning "tracking disabled:
every merged PR is grandfathered" — exactly the pre-launch behaviour, so no
historical PR is ever retroactively penalized.

Advisory by construction: no EXP row, task completion, streak or
verification-queue row is touched — compliance never rewrites earned data.

Revision ID: e7f8a9b0c1d2
Revises: d6e7f8a9b0c1
Create Date: 2026-12-05
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "e7f8a9b0c1d2"
down_revision = "d6e7f8a9b0c1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "cohorts",
        sa.Column("compliance_cutoff_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("cohorts", "compliance_cutoff_at")
