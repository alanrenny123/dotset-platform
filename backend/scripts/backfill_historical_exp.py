"""Audited historical baseline EXP for verified work with no attributable PR.

The cohort started before this platform existed. Some students completed real
work (verified in Week1_week2.xlsx and now recorded in ``task_completions``)
but have no merged PR attributed to them, so the GitHub sync never paid them
anything. This script closes that gap without ever fabricating a PR:

  * a student qualifies when they have ZERO ``github_merged`` EXP rows and at
    least one completed task,
  * they are granted ``4 x completed_task_count`` EXP as ONE
    ``source='historical_backfill'`` row (no repo/pr — there is no PR),
  * the partial unique index ``uq_exp_historical_per_student`` caps it at one
    row per student, so re-running is a no-op,
  * every grant writes an ``audit_logs`` row,
  * ``students.exp_total`` / ``students.rank`` are rebuilt from the ledgers.

``sync_service`` will not touch these rows: it only ever inserts new
``github_merged`` rows and always recomputes totals from the ledger, so the
baseline survives every future sync and never double-counts.

Usage (from backend/):
    ..\\.venv\\Scripts\\python.exe scripts\\backfill_historical_exp.py           # dry run
    ..\\.venv\\Scripts\\python.exe scripts\\backfill_historical_exp.py --apply   # write
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import func, select  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.models import (  # noqa: E402
    AuditLog,
    Cohort,
    CohortStatus,
    ExpTransaction,
    ExpTransactionSource,
    Student,
    TaskCompletion,
    User,
)
from app.sync_service import SyncService  # noqa: E402

EXP_PER_VERIFIED_TASK = 4
REASON = (
    "Historical baseline: verified pre-platform task completions "
    "(Week1_week2.xlsx reconciliation) with no attributable merged pull request"
)


def build_plan(db) -> dict:
    """Compute (without writing) every grant the backfill would make."""
    cohort = db.execute(
        select(Cohort).where(Cohort.status == CohortStatus.active)
    ).scalar_one()

    students = list(
        db.execute(
            select(Student).where(
                Student.cohort_id == cohort.id,
                Student.enrollment_status == "enrolled",
            )
        ).scalars()
    )

    plan = {"cohort": cohort.slug, "grants": [], "already_covered": [], "no_work": []}

    for s in students:
        paid = db.execute(
            select(func.count(ExpTransaction.id)).where(
                ExpTransaction.student_id == s.id,
                ExpTransaction.source == ExpTransactionSource.github_merged,
            )
        ).scalar_one()
        baseline = db.execute(
            select(func.count(ExpTransaction.id)).where(
                ExpTransaction.student_id == s.id,
                ExpTransaction.source == ExpTransactionSource.historical_backfill,
            )
        ).scalar_one()
        done = db.execute(
            select(func.count(TaskCompletion.id)).where(
                TaskCompletion.student_id == s.id
            )
        ).scalar_one()

        if baseline:
            plan["already_covered"].append(s.roll_no)
        elif paid == 0 and done > 0:
            plan["grants"].append(
                {
                    "roll_no": s.roll_no,
                    "student_id": s.id,
                    "completed_tasks": int(done),
                    "amount": int(done) * EXP_PER_VERIFIED_TASK,
                }
            )
        elif paid > 0:
            plan["already_covered"].append(s.roll_no)
        else:
            plan["no_work"].append(s.roll_no)

    return plan


def print_plan(plan: dict) -> None:
    print("=" * 68)
    print("HISTORICAL BASELINE EXP (read-only)")
    print("=" * 68)
    print(f"cohort: {plan['cohort']}")
    print(f"\ngrants to make: {len(plan['grants'])}")
    for g in plan["grants"]:
        print(
            f"  {g['roll_no']}: {g['completed_tasks']} verified tasks "
            f"x {EXP_PER_VERIFIED_TASK} = {g['amount']} EXP"
        )
    print(f"\nalready covered (PR or baseline EXP): {plan['already_covered']}")
    print(f"no verified work, nothing to grant:  {plan['no_work']}")


def apply_plan(db, plan: dict) -> dict:
    actor = db.execute(
        select(User).where(User.email == "admin@dotset.local")
    ).scalar_one_or_none()
    if actor is None:
        raise SystemExit("admin user admin@dotset.local not found — cannot audit")

    applied = 0
    for g in plan["grants"]:
        # hard idempotency check (also backed by uq_exp_historical_per_student)
        exists = db.execute(
            select(ExpTransaction.id).where(
                ExpTransaction.student_id == g["student_id"],
                ExpTransaction.source == ExpTransactionSource.historical_backfill,
            )
        ).scalar_one_or_none()
        if exists is not None:
            continue

        row = ExpTransaction(
            student_id=g["student_id"],
            repo_full_name=None,
            pr_number=None,
            pr_id=None,
            source=ExpTransactionSource.historical_backfill,
            amount=g["amount"],
            reason=REASON,
        )
        db.add(row)
        db.flush()
        db.add(
            AuditLog(
                actor_id=actor.id,
                actor_email=actor.email,
                action="backfill.historical_exp",
                entity="exp_transactions",
                entity_id=str(row.id),
                before_json=json.dumps({"exp_total": 0, "source": None}),
                after_json=json.dumps(
                    {
                        "student": g["roll_no"],
                        "amount": g["amount"],
                        "completed_tasks": g["completed_tasks"],
                        "rate": EXP_PER_VERIFIED_TASK,
                        "source": "historical_backfill",
                        "reason": REASON,
                    }
                ),
            )
        )
        applied += 1

    db.commit()
    # rebuild cached projections (exp_total / merged_pr_count / rank)
    SyncService(db).recompute_projection()
    return applied


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true", help="write grants (default: dry run)")
    args = ap.parse_args()

    db = SessionLocal()
    try:
        plan = build_plan(db)
        print_plan(plan)
        if not args.apply:
            print("\nDRY RUN — no writes performed. Re-run with --apply to execute.")
            return 0
        applied = apply_plan(db, plan)
        print(f"\nAPPLIED: {applied} baseline grant(s)")

        exp = db.execute(select(func.coalesce(func.sum(ExpTransaction.amount), 0))).scalar()
        print(f"post: exp_sum={int(exp)}")
        for roll in (g["roll_no"] for g in plan["grants"]):
            s = db.execute(select(Student).where(Student.roll_no == roll)).scalar_one()
            print(f"  {roll}: exp_total={s.exp_total} rank={s.rank}")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
