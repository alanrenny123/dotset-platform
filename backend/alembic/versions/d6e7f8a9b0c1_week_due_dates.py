"""Week deadlines (Feature 2 — advisory punctuality tracking)

Adds ``weeks.due_date`` — an OPTIONAL deadline used only to label
completions as on-time vs late for reporting. Existing weeks all get
``due_date = NULL`` (no deadline), which is the "no_deadline" state the
API and UI already understand.

Advisory by construction: no EXP table, task_completions row, streak or
verification-queue row is touched — punctuality never rewrites earned data.

Revision ID: d6e7f8a9b0c1
Revises: c5a8d2f91e07
Create Date: 2026-12-05
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "d6e7f8a9b0c1"
down_revision = "c5a8d2f91e07"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "weeks",
        sa.Column("due_date", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("weeks", "due_date")
