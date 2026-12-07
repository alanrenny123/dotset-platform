"""Historical baseline EXP + guild streak rules.

Historical baseline EXP
-----------------------
The cohort started before this platform existed, so some students have work
verified in the manual Excel tracker but no attributable merged PR. That work
must be paid exactly once as an audited ``source='historical_backfill'`` row —
never as a fabricated ``pull_requests`` row — without disturbing the PR rules:

  * 4 EXP per verified task,
  * only students with ZERO PR payouts qualify,
  * one baseline row per student (re-running is a no-op),
  * ``merged_pr_count`` stays a PR counter and is NOT inflated,
  * a later sync adds +4 for a new merged PR on top of the baseline.

Guild streak
------------
Consecutive completed weeks counted backwards from the cohort's current active
week (`_current_week` = highest week with cohort activity, at least 1). A week
counts as completed when the student has zero pending tasks in it; walk from
`current_week` down to week 1, +1 per completed week, stop at the first miss:

  * current week 2: W1 done + W2 incomplete -> 0
  * current week 2: W1 done + W2 done       -> 2
  * current week 3: W1 done + W2 incomplete + W3 done -> 1;
    once W2 catches up -> 3
  * no completed week                        -> 0
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.models import (
    AuditLog,
    Cohort,
    CohortStatus,
    ExpTransaction,
    ExpTransactionSource,
    Student,
    Task,
    TaskCompletion,
    Week,
)
from app.routers.public import _current_week, _streak_map
from app.sync_service import EXP_PER_MERGED_PR, SyncService
from tests.conftest import FakeGitHubClient, make_pr


# -- helpers ----------------------------------------------------------------


def _load_backfill_module():
    """Import scripts/backfill_historical_exp.py by path (scripts/ is not a package)."""
    path = Path(__file__).resolve().parents[1] / "scripts" / "backfill_historical_exp.py"
    spec = importlib.util.spec_from_file_location("backfill_historical_exp", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


backfill = _load_backfill_module()


def _student(db, roll_no: str) -> Student:
    return db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()


def _exp_rows(db, roll_no: str, source: ExpTransactionSource | None = None):
    stmt = (
        select(ExpTransaction)
        .join(Student, Student.id == ExpTransaction.student_id)
        .where(Student.roll_no == roll_no)
    )
    if source is not None:
        stmt = stmt.where(ExpTransaction.source == source)
    return list(db.execute(stmt).scalars())


def _exp_sum(db, roll_no: str) -> int:
    return int(
        db.execute(
            select(func.coalesce(func.sum(ExpTransaction.amount), 0))
            .join(Student, Student.id == ExpTransaction.student_id)
            .where(Student.roll_no == roll_no)
        ).scalar_one()
    )


def _complete_week(db, roll_no: str, week_no: int) -> int:
    """Mark every curriculum task of ``week_no`` done for the student."""
    student = _student(db, roll_no)
    tasks = list(
        db.execute(
            select(Task)
            .join(Week, Week.id == Task.week_id)
            .where(Week.week_number == week_no)
            .order_by(Task.sort_order)
        ).scalars()
    )
    assert tasks, f"week {week_no} has no curriculum tasks"
    added = 0
    for task in tasks:
        exists = db.execute(
            select(TaskCompletion.id).where(
                TaskCompletion.student_id == student.id,
                TaskCompletion.task_id == task.id,
            )
        ).scalar_one_or_none()
        if exists is None:
            db.add(TaskCompletion(student_id=student.id, task_id=task.id, source="manual"))
            added += 1
    db.commit()
    return added


def _streak_for(db, roll_no: str) -> int:
    cohort = db.execute(select(Cohort).where(Cohort.status == CohortStatus.active)).scalar_one()
    return _streak_map(db, cohort).get(_student(db, roll_no).id, 0)


def _run(db, prs, commits=None) -> dict:
    return SyncService(db, client=FakeGitHubClient(prs=prs, commits=commits or {})).run().as_dict()


@pytest.fixture()
def client(engine, db):
    from app.main import app

    with TestClient(app) as c:
        yield c


# -- historical baseline EXP ------------------------------------------------


def test_baseline_pays_four_per_verified_task_for_student_with_no_pr_exp(seeded_db):
    db = seeded_db
    added = _complete_week(db, "DE1", 1)  # 9 verified tasks, no PRs yet
    assert added == 9

    plan = backfill.build_plan(db)
    grants = {g["roll_no"]: g for g in plan["grants"]}
    assert "DE1" in grants, "verified work with no PR EXP must qualify"
    assert grants["DE1"]["amount"] == 9 * EXP_PER_MERGED_PR

    applied = backfill.apply_plan(db, plan)
    assert applied == 1

    rows = _exp_rows(db, "DE1", ExpTransactionSource.historical_backfill)
    assert len(rows) == 1
    assert rows[0].amount == 36
    assert rows[0].repo_full_name is None, "a baseline has no PR to point at"
    assert rows[0].pr_number is None
    assert _student(db, "DE1").exp_total == 36


def test_baseline_never_grants_to_a_student_who_already_earned_pr_exp(seeded_db):
    db = seeded_db
    _run(db, [make_pr(1, author="Nidhin506", title="G0.1 first commit")])  # DE1 -> 4 EXP
    _complete_week(db, "DE1", 1)

    plan = backfill.build_plan(db)
    assert "DE1" not in {g["roll_no"] for g in plan["grants"]}, (
        "a student with PR payouts must not also get a baseline"
    )
    assert backfill.apply_plan(db, plan) == 0
    assert _exp_sum(db, "DE1") == EXP_PER_MERGED_PR


def test_baseline_grant_is_idempotent(seeded_db):
    db = seeded_db
    _complete_week(db, "DE1", 1)

    first = backfill.apply_plan(db, backfill.build_plan(db))
    assert first == 1
    assert _exp_sum(db, "DE1") == 36

    # second run: nothing to do, ledger unchanged
    second = backfill.apply_plan(db, backfill.build_plan(db))
    assert second == 0
    assert _exp_sum(db, "DE1") == 36
    assert len(_exp_rows(db, "DE1", ExpTransactionSource.historical_backfill)) == 1


def test_baseline_does_not_inflate_merged_pr_count(seeded_db):
    db = seeded_db
    _complete_week(db, "DE1", 1)
    backfill.apply_plan(db, backfill.build_plan(db))

    student = _student(db, "DE1")
    assert student.exp_total == 36
    assert student.merged_pr_count == 0, "a baseline is EXP, not a merged PR"
    assert student.completed_task_count == 9


def test_baseline_is_audited(seeded_db):
    db = seeded_db
    _complete_week(db, "DE1", 1)
    backfill.apply_plan(db, backfill.build_plan(db))

    rows = list(
        db.execute(
            select(AuditLog).where(AuditLog.action == "backfill.historical_exp")
        ).scalars()
    )
    assert len(rows) == 1
    after = json.loads(rows[0].after_json)
    assert after["student"] == "DE1"
    assert after["amount"] == 36
    assert after["source"] == "historical_backfill"
    assert rows[0].actor_email == "admin@dotset.local"


def test_sync_preserves_baseline_and_pays_new_merged_pr_on_top(seeded_db):
    db = seeded_db
    _complete_week(db, "DE1", 1)                      # 9 tasks -> 36 baseline
    backfill.apply_plan(db, backfill.build_plan(db))
    assert _exp_sum(db, "DE1") == 36

    # a real merged PR later lands for the same student: +4, baseline intact
    _run(db, [make_pr(11, author="Nidhin506", title="G0.2 snowflake login")])
    assert _exp_sum(db, "DE1") == 36 + EXP_PER_MERGED_PR
    assert len(_exp_rows(db, "DE1", ExpTransactionSource.historical_backfill)) == 1
    assert len(_exp_rows(db, "DE1", ExpTransactionSource.github_merged)) == 1
    assert _student(db, "DE1").merged_pr_count == 1, "only the PR counts here"

    # re-running sync must not double-pay either row
    _run(db, [make_pr(11, author="Nidhin506", title="G0.2 snowflake login")])
    assert _exp_sum(db, "DE1") == 36 + EXP_PER_MERGED_PR


def test_baseline_rows_cannot_break_the_flat_four_rule_for_pr_rows(seeded_db):
    """UNIQUE(repo, pr) and amount=4 still guard every github_merged row."""
    from sqlalchemy.exc import IntegrityError

    db = seeded_db
    student = _student(db, "DE1")
    # a PR payout that is not 4 EXP must still be rejected by the DB
    with pytest.raises(IntegrityError):
        db.add(
            ExpTransaction(
                student_id=student.id,
                repo_full_name="StartwithDot/DATA_ENGINEERING_SPRINT-1",
                pr_number=999,
                source=ExpTransactionSource.github_merged,
                amount=7,
                reason="should violate ck_exp_amount_is_four",
            )
        )
        db.flush()
    db.rollback()


# -- guild streak -----------------------------------------------------------


def test_streak_is_two_when_both_weeks_are_fully_complete(seeded_db):
    db = seeded_db
    _complete_week(db, "DE3", 1)
    _complete_week(db, "DE3", 2)
    assert _streak_for(db, "DE3") == 2


def test_streak_is_one_when_only_one_week_is_complete(seeded_db):
    db = seeded_db
    _complete_week(db, "DE3", 2)   # skips week 1 entirely — still counts
    assert _streak_for(db, "DE3") == 1


def test_streak_is_zero_when_a_later_week_is_incomplete(seeded_db):
    """W1 done + W2 incomplete at current week 2 -> 0 (Excel Guild Streak rule)."""
    db = seeded_db
    _complete_week(db, "DE3", 1)   # week 1 done...
    _complete_week(db, "DE8", 2)   # ...but the cohort's current week is 2
    assert _streak_for(db, "DE3") == 0, "the run breaks at the first incomplete week"
    assert _streak_for(db, "DE8") == 1   # W2 done, W1 missed -> stop after 1


def test_streak_breaks_at_the_gap_then_recovers_when_it_is_filled(seeded_db):
    """current week 3: W1 done + W2 incomplete + W3 done -> 1; W2 catch-up -> 3."""
    db = seeded_db
    _complete_week(db, "DE3", 1)
    assert _streak_for(db, "DE3") == 1   # current week is 1 (only W1 has activity)

    _complete_week(db, "DE3", 3)         # cohort is now active through week 3
    assert _streak_for(db, "DE3") == 1, "W2 incomplete breaks the run at 1"

    _complete_week(db, "DE3", 2)         # filling the gap completes the run
    assert _streak_for(db, "DE3") == 3


def test_streak_is_zero_for_students_with_no_completions(seeded_db):
    db = seeded_db
    _complete_week(db, "DE3", 1)
    _complete_week(db, "DE3", 2)
    assert _streak_for(db, "DE7") == 0


def test_streak_is_computed_not_hardcoded(seeded_db):
    """Same curriculum, different work -> different streak (no lookup table)."""
    db = seeded_db
    _complete_week(db, "DE1", 1)
    _complete_week(db, "DE1", 2)
    _complete_week(db, "DE2", 2)
    assert _streak_for(db, "DE1") == 2
    assert _streak_for(db, "DE2") == 1
    assert _streak_for(db, "DE5") == 0


def test_current_week_is_shared_between_summary_and_streak_map(seeded_db, client, db):
    """`_streak_map` and `/api/summary` must agree on the current week."""
    cohort = db.execute(select(Cohort).where(Cohort.status == CohortStatus.active)).scalar_one()

    # no cohort activity yet -> floor of week 1 on both surfaces
    assert _current_week(db, cohort) == 1
    assert client.get("/api/summary").json()["current_week"] == 1

    # activity through week 2 -> both report week 2, and the streak walks from it
    _complete_week(db, "DE3", 1)
    _complete_week(db, "DE3", 2)
    assert _current_week(db, cohort) == 2
    assert client.get("/api/summary").json()["current_week"] == 2
    assert _streak_for(db, "DE3") == 2


# -- streak exposed on the API ----------------------------------------------


def test_leaderboard_and_profile_expose_streak(client, db):
    _complete_week(db, "DE3", 1)
    _complete_week(db, "DE3", 2)
    _complete_week(db, "DE8", 2)
    _complete_week(db, "DE5", 1)   # W1 only — current week 2 breaks the run -> 0

    board = client.get("/api/leaderboard").json()["items"]
    by_roll = {row["roll_no"]: row for row in board}
    assert by_roll["DE3"]["streak"] == 2
    assert by_roll["DE8"]["streak"] == 1
    assert by_roll["DE5"]["streak"] == 0, "W1 done + W2 incomplete must be 0"
    assert by_roll["DE1"]["streak"] == 0
    assert all(isinstance(row["streak"], int) for row in board)

    profile = client.get("/api/students/DE3").json()
    assert profile["streak"] == 2
    assert profile["student"]["streak"] == 2
    assert client.get("/api/students/DE5").json()["streak"] == 0

    listing = client.get("/api/students").json()["items"]
    assert {r["roll_no"]: r["streak"] for r in listing}["DE3"] == 2
    assert {r["roll_no"]: r["streak"] for r in listing}["DE5"] == 0


def test_weekly_scope_leaderboard_also_carries_streak(client, db):
    _complete_week(db, "DE3", 1)
    _complete_week(db, "DE3", 2)

    data = client.get("/api/leaderboard?scope=week&week=1").json()
    assert data["scope"] == "week"
    assert all("streak" in row for row in data["items"])
