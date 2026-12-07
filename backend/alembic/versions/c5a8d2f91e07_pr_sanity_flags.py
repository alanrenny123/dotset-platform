"""PR sanity flags (Feature 1 — folder-ownership / anti-EXP farming)

Adds the metadata the invigilator needs to spot suspicious PRs:

  * ``pull_requests.flags``          — NULL = never evaluated (every
    historical PR stays NULL: files are only fetched for newly discovered /
    newly merged PRs), [] = evaluated and clean, ["trivial_diff", ...] =
    flagged.
  * ``pull_requests.changed_files``  — the file summary the flags were
    computed from: [{"path", "additions", "deletions", "changes"}].
  * ``queue_kind`` gains ``pr_sanity`` — one verification_queue row per
    flagged PR. Existing queue rows, EXP transactions (including the
    historical backfill) and task completions are untouched: flags are
    advisory and never rewrite earned data.

Revision ID: c5a8d2f91e07
Revises: 3f1a9c2b7d41
Create Date: 2026-12-05
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "c5a8d2f91e07"
down_revision = "3f1a9c2b7d41"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ALTER TYPE ... ADD VALUE cannot run inside a transaction block on every
    # supported PostgreSQL version, so it runs in autocommit. The new value is
    # only *used* by later statements/transactions, which is the one thing
    # PostgreSQL forbids doing inside the same transaction as the ADD.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE queue_kind ADD VALUE IF NOT EXISTS 'pr_sanity'")

    op.add_column("pull_requests", sa.Column("flags", sa.JSON(), nullable=True))
    op.add_column("pull_requests", sa.Column("changed_files", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("pull_requests", "changed_files")
    op.drop_column("pull_requests", "flags")
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE queue_kind DROP VALUE IF NOT EXISTS 'pr_sanity'")
