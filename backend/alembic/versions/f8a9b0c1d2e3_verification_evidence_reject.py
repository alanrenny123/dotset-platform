"""Verification evidence + explicit rejection (Feature 5)

Adds the data the invigilator's evidence drawer and the auditable reject
flow need:

  * ``pull_requests.merged_by`` — who merged the PR. GitHub's *list*
    endpoint omits this key entirely (verified live), so sync fills it from
    one PR *detail* call per merged PR entering the sync delta. NULL = not
    fetched yet (every historical row). Evidence only — never scored.
  * ``queue_status`` gains ``rejected`` — the invigilator inspected the
    evidence and ruled the claim invalid. Distinct from ``dismissed``
    (parked without a verdict). A rejection never credits a task, always
    carries a non-blank reason, and always lands in ``audit_logs``.

No EXP transaction, task completion, streak or credit row is touched:
Feature 5 only records verdicts about work, it never rewrites earned data.

Revision ID: f8a9b0c1d2e3
Revises: e7f8a9b0c1d2
Create Date: 2026-12-07
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "f8a9b0c1d2e3"
down_revision = "e7f8a9b0c1d2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ALTER TYPE ... ADD VALUE cannot run inside a transaction block on every
    # supported PostgreSQL version, so it runs in autocommit. The new value is
    # only *used* by later statements/transactions, which is the one thing
    # PostgreSQL forbids doing inside the same transaction as the ADD.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE queue_status ADD VALUE IF NOT EXISTS 'rejected'")

    op.add_column(
        "pull_requests",
        sa.Column("merged_by", sa.String(length=255), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("pull_requests", "merged_by")
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE queue_status DROP VALUE IF NOT EXISTS 'rejected'")
