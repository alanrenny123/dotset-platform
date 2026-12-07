"""Weekly leaderboard freeze + random spot-check sampling (Feature 6)

Two new audit-only tables — neither touches EXP, task credit or streaks:

  * ``weekly_snapshots`` — an immutable copy of a week's report/standings
    at freeze time. ``UNIQUE(cohort_id, week_id)`` makes a second freeze
    impossible: a frozen week cannot be silently overwritten (the endpoint
    answers 409 instead).
  * ``spot_checks`` — randomly sampled merged PRs up for code-quality
    review. ``UNIQUE(cohort_id, pr_id)`` guarantees the same PR is never
    sampled twice for a cohort.

Revision ID: a4b5c6d7e8f9
Revises: f8a9b0c1d2e3
Create Date: 2026-12-07
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "a4b5c6d7e8f9"
down_revision = "f8a9b0c1d2e3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "weekly_snapshots",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("cohort_id", sa.Integer(), nullable=False),
        sa.Column("week_id", sa.Integer(), nullable=False),
        sa.Column("rows_json", sa.JSON(), nullable=False),
        sa.Column("frozen_by", sa.Integer(), nullable=False),
        sa.Column("frozen_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["cohort_id"], ["cohorts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["week_id"], ["weeks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["frozen_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("cohort_id", "week_id", name="uq_snapshot_cohort_week"),
    )

    op.create_table(
        "spot_checks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("cohort_id", sa.Integer(), nullable=False),
        sa.Column("week_number", sa.Integer(), nullable=False),
        sa.Column("pr_id", sa.Integer(), nullable=False),
        sa.Column("student_id", sa.Integer(), nullable=True),
        sa.Column(
            "status",
            sa.Enum("pending", "passed", "flagged", name="spot_check_status"),
            nullable=False,
        ),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("sampled_by", sa.Integer(), nullable=False),
        sa.Column("sampled_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reviewed_by", sa.Integer(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["cohort_id"], ["cohorts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["pr_id"], ["pull_requests.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["student_id"], ["students.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["sampled_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["reviewed_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("cohort_id", "pr_id", name="uq_spotcheck_cohort_pr"),
    )
    op.create_index("ix_spot_checks_status", "spot_checks", ["status"])


def downgrade() -> None:
    op.drop_index("ix_spot_checks_status", table_name="spot_checks")
    op.drop_table("spot_checks")
    with op.get_context().autocommit_block():
        op.execute("DROP TYPE IF EXISTS spot_check_status")
    op.drop_table("weekly_snapshots")
