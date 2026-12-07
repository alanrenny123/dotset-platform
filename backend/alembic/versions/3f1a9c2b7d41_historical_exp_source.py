"""historical EXP baseline source

Adds ``exp_transactions.source`` so an audited pre-platform baseline grant can
live in the same ledger as PR payouts without breaking the rules that protect
PR payouts:

  * ``UNIQUE(repo_full_name, pr_number)`` is untouched — PR rows still pay once.
  * ``ck_exp_amount_is_four`` is relaxed to "amount = 4 UNLESS this is an
    historical backfill row", so a baseline of 4 x verified tasks is legal.
  * ``repo_full_name``/``pr_number`` become nullable, because a baseline row
    has no PR.  NULLs do not collide under the existing UNIQUE, so PR payouts
    are unaffected.
  * a partial UNIQUE(student_id) WHERE source = 'historical_backfill' caps the
    baseline at one row per student — the idempotency backstop.

Revision ID: 3f1a9c2b7d41
Revises: 270d3bf5da08
Create Date: 2026-12-05
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "3f1a9c2b7d41"
down_revision = "270d3bf5da08"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. the source enum
    op.execute(
        "CREATE TYPE exp_transaction_source "
        "AS ENUM ('github_merged', 'historical_backfill')"
    )
    op.add_column(
        "exp_transactions",
        sa.Column(
            "source",
            sa.Enum(
                "github_merged",
                "historical_backfill",
                name="exp_transaction_source",
            ),
            nullable=False,
            server_default="github_merged",
        ),
    )

    # 2. a baseline row has no PR to point at
    op.alter_column(
        "exp_transactions", "repo_full_name", existing_type=sa.String(255), nullable=True
    )
    op.alter_column(
        "exp_transactions", "pr_number", existing_type=sa.Integer(), nullable=True
    )

    # 3. only an audited baseline may differ from the flat 4
    op.drop_constraint("ck_exp_amount_is_four", "exp_transactions", type_="check")
    op.create_check_constraint(
        "ck_exp_amount_is_four",
        "exp_transactions",
        "source = 'historical_backfill' OR amount = 4",
    )

    # 4. at most one baseline per student
    op.create_index(
        "uq_exp_historical_per_student",
        "exp_transactions",
        ["student_id"],
        unique=True,
        postgresql_where=sa.text("source = 'historical_backfill'"),
    )


def downgrade() -> None:
    op.drop_index("uq_exp_historical_per_student", table_name="exp_transactions")
    op.drop_constraint("ck_exp_amount_is_four", "exp_transactions", type_="check")
    op.create_check_constraint(
        "ck_exp_amount_is_four",
        "exp_transactions",
        "amount = 4",
    )
    op.alter_column(
        "exp_transactions", "repo_full_name", existing_type=sa.String(255), nullable=False
    )
    op.alter_column(
        "exp_transactions", "pr_number", existing_type=sa.Integer(), nullable=False
    )
    op.drop_column("exp_transactions", "source")
    op.execute("DROP TYPE exp_transaction_source")
