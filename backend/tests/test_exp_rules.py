"""EXP and leaderboard business rules (spec Parts 6, 17).

  1. One task in one merged PR        = 4 EXP
  2. Three tasks in one merged PR     = 4 EXP
  3. Three separate merged PRs        = 12 EXP
  4. Closed PR without merge          = 0 EXP
  5. Duplicate task in another PR     = +4 EXP but no duplicate completion credit
  6. Re-running sync never double-pays
"""

from __future__ import annotations

import pytest
from sqlalchemy import func, select

from app.models import ExpTransaction, PullRequest, Student, Task, TaskCompletion
from app.sync_service import EXP_PER_MERGED_PR, SyncService
from tests.conftest import FakeGitHubClient, make_pr


def _exp(db, roll_no: str) -> int:
    s = db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()
    return int(
        db.execute(
            select(func.coalesce(func.sum(ExpTransaction.amount), 0)).where(
                ExpTransaction.student_id == s.id
            )
        ).scalar_one()
    )


def _merged_count(db, roll_no: str) -> int:
    s = db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()
    return int(
        db.execute(
            select(func.count(ExpTransaction.id)).where(ExpTransaction.student_id == s.id)
        ).scalar_one()
    )


def _completions(db, roll_no: str) -> int:
    s = db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()
    return int(
        db.execute(
            select(func.count(TaskCompletion.id)).where(TaskCompletion.student_id == s.id)
        ).scalar_one()
    )


def _run(db, prs, commits=None) -> dict:
    client = FakeGitHubClient(prs=prs, commits=commits or {})
    return SyncService(db, client=client).run().as_dict()


# -- rule 1 ----------------------------------------------------------------


def test_one_task_one_merged_pr_4_exp(seeded_db):
    db = seeded_db
    # DE1 -> github Nidhin506
    _run(db, [make_pr(1, author="Nidhin506", title="G0.1 first commit and pull request")])

    assert _exp(db, "DE1") == 4
    assert _merged_count(db, "DE1") == 1
    assert _completions(db, "DE1") == 1


# -- rule 2 ----------------------------------------------------------------


def test_three_tasks_one_merged_pr_still_4_exp(seeded_db):
    db = seeded_db
    _run(
        db,
        [make_pr(2, author="Nidhin506", title="Week 1 - G0.1, G0.2, B1.1")],
        commits={2: ["G0.1 first commit", "G0.2 snowflake login", "B1.1 discovery brief"]},
    )

    assert _exp(db, "DE1") == 4, "A PR with 3 tasks must earn exactly 4 EXP"
    assert _completions(db, "DE1") == 3, "but all 3 tasks count as completed"


# -- rule 3 ----------------------------------------------------------------


def test_three_separate_merged_prs_12_exp(seeded_db):
    db = seeded_db
    _run(
        db,
        [
            make_pr(3, author="Nidhin506", title="G0.1 first commit"),
            make_pr(4, author="Nidhin506", title="G0.2 snowflake login"),
            make_pr(5, author="Nidhin506", title="G0.3 vscode setup"),
        ],
    )

    assert _exp(db, "DE1") == 12
    assert _merged_count(db, "DE1") == 3
    assert _completions(db, "DE1") == 3


# -- rule 4 ----------------------------------------------------------------


def test_closed_without_merge_earns_nothing(seeded_db):
    db = seeded_db
    prs = [
        make_pr(6, author="Nidhin506", title="G0.1 attempt", merged=False, state="closed"),
        make_pr(7, author="Nidhin506", title="G0.2 attempt", merged=False, state="closed"),
    ]
    _run(db, prs)

    assert _exp(db, "DE1") == 0, "Closed-without-merge must never earn EXP"
    assert _merged_count(db, "DE1") == 0
    assert _completions(db, "DE1") == 0


def test_open_pr_earns_nothing(seeded_db):
    db = seeded_db
    _run(db, [make_pr(8, author="Nidhin506", title="G0.1 wip", merged=False, state="open")])
    assert _exp(db, "DE1") == 0
    assert _completions(db, "DE1") == 0


# -- rule 5 ----------------------------------------------------------------


def test_duplicate_task_in_second_pr_gives_exp_but_no_double_credit(seeded_db):
    db = seeded_db
    _run(
        db,
        [
            make_pr(9, author="Nidhin506", title="G0.1 first commit"),
            make_pr(10, author="Nidhin506", title="G0.1 again fixed"),
        ],
    )

    assert _exp(db, "DE1") == 8, "Second merged PR still pays 4 EXP"
    assert _completions(db, "DE1") == 1, "but task credit must NOT double"


# -- rule 6: idempotency ---------------------------------------------------


def test_sync_is_idempotent(seeded_db):
    db = seeded_db
    prs = [
        make_pr(11, author="Nidhin506", title="G0.1 first commit"),
        make_pr(12, author="Nidhin506", title="G0.2 snowflake"),
    ]
    commits = {11: ["G0.1 first commit"], 12: ["G0.2 snowflake"]}

    first = _run(db, prs, commits)
    exp_after_first = _exp(db, "DE1")

    second = _run(db, prs, commits)
    third = _run(db, prs, commits)

    assert _exp(db, "DE1") == exp_after_first, "Re-running sync must not change EXP"
    assert first["exp_transactions_created"] == 2
    assert second["exp_transactions_created"] == 0, "No new EXP on re-sync"
    assert third["exp_transactions_created"] == 0

    # PR rows not duplicated either
    pr_rows = db.execute(select(func.count(PullRequest.id))).scalar_one()
    assert pr_rows == 2


def test_pr_row_created_exactly_once(seeded_db):
    db = seeded_db
    prs = [make_pr(13, author="Nidhin506", title="G0.1 first commit")]
    _run(db, prs)
    _run(db, prs)
    _run(db, prs)
    rows = db.execute(
        select(func.count(PullRequest.id)).where(PullRequest.pr_number == 13)
    ).scalar_one()
    assert rows == 1


# -- unknown contributor ---------------------------------------------------


def test_unknown_contributor_gets_no_points_and_is_queued(seeded_db):
    db = seeded_db
    from app.models import QueueKind, QueueStatus, VerificationQueue

    _run(db, [make_pr(14, author="totally-unknown-user", title="G0.1 first commit")])

    # No student received anything
    total_exp = db.execute(select(func.coalesce(func.sum(ExpTransaction.amount), 0))).scalar_one()
    assert int(total_exp) == 0

    queued = db.execute(
        select(VerificationQueue).where(VerificationQueue.kind == QueueKind.unknown_contributor)
    ).scalars().all()
    assert len(queued) == 1
    assert queued[0].status == QueueStatus.pending
    assert "totally-unknown-user" in (queued[0].payload or "")


# -- missing task declaration ---------------------------------------------


def test_merged_pr_without_task_declaration_earns_exp_not_completion(seeded_db):
    db = seeded_db
    from app.models import QueueKind, VerificationQueue

    _run(db, [make_pr(15, author="Nidhin506", title="Week2 work")],
         commits={15: ["task_1", "added comments"]})

    assert _exp(db, "DE1") == 4, "EXP is earned regardless of task declaration"
    assert _completions(db, "DE1") == 0, "no task credit without a valid declaration"

    queued = db.execute(
        select(VerificationQueue).where(VerificationQueue.kind == QueueKind.no_task_declared)
    ).scalars().all()
    assert len(queued) == 1


# -- invalid task id -------------------------------------------------------


def test_invalid_task_id_is_queued_not_counted(seeded_db):
    db = seeded_db
    from app.models import QueueKind, VerificationQueue

    _run(db, [make_pr(16, author="Nidhin506", title="Z9.9 nonexistent task")])

    assert _completions(db, "DE1") == 0
    queued = db.execute(
        select(VerificationQueue).where(VerificationQueue.kind == QueueKind.invalid_task_id)
    ).scalars().all()
    assert len(queued) == 1


# -- database-level guarantees --------------------------------------------


def test_db_rejects_duplicate_exp_for_same_pr(seeded_db):
    """The UNIQUE constraint itself must reject a double payment."""
    db = seeded_db
    student = db.execute(select(Student).where(Student.roll_no == "DE1")).scalar_one()

    db.add(ExpTransaction(student_id=student.id, repo_full_name="r/r", pr_number=99, amount=4))
    db.flush()

    db.add(ExpTransaction(student_id=student.id, repo_full_name="r/r", pr_number=99, amount=4))
    with pytest.raises(Exception) as excinfo:
        db.flush()
    assert "uq_exp_repo_pr" in str(excinfo.value) or "unique" in str(excinfo.value).lower()


def test_db_rejects_duplicate_task_completion(seeded_db):
    db = seeded_db
    student = db.execute(select(Student).where(Student.roll_no == "DE1")).scalar_one()
    task = db.execute(select(Task).where(Task.task_id == "G0.1")).scalar_one()

    db.add(TaskCompletion(student_id=student.id, task_id=task.id))
    db.flush()
    db.add(TaskCompletion(student_id=student.id, task_id=task.id))
    with pytest.raises(Exception) as excinfo:
        db.flush()
    assert "uq_completion_student_task" in str(excinfo.value) or "unique" in str(excinfo.value).lower()


def test_db_rejects_non_four_exp_amount(seeded_db):
    db = seeded_db
    student = db.execute(select(Student).where(Student.roll_no == "DE1")).scalar_one()
    db.add(ExpTransaction(student_id=student.id, repo_full_name="r/r", pr_number=100, amount=7))
    with pytest.raises(Exception) as excinfo:
        db.flush()
    assert "ck_exp_amount_is_four" in str(excinfo.value) or "check" in str(excinfo.value).lower()


# -- ranking ---------------------------------------------------------------


def test_ranking_orders_by_exp_deterministically(seeded_db):
    db = seeded_db
    # Two students with PRs: Nidhin506 (DE1) and BILIN7 (DE5)
    _run(
        db,
        [
            make_pr(20, author="Nidhin506", title="G0.1 first commit"),
            make_pr(21, author="Nidhin506", title="G0.2 snowflake"),
            make_pr(22, author="BILIN7", title="G0.1 first commit"),
        ],
    )

    ranked = db.execute(
        select(Student).where(Student.roll_no.in_(("DE1", "DE5"))).order_by(Student.rank)
    ).scalars().all()

    assert ranked[0].roll_no == "DE1"      # 8 EXP
    assert ranked[1].roll_no == "DE5"      # 4 EXP
    assert ranked[0].exp_total == 8
    assert ranked[1].exp_total == 4


def test_exp_always_multiple_of_four(seeded_db):
    db = seeded_db
    _run(
        db,
        [
            make_pr(30, author="Nidhin506", title="G0.1 a"),
            make_pr(31, author="Nidhin506", title="G0.2 b"),
            make_pr(32, author="Nidhin506", title="G0.3 c"),
        ],
    )
    total = db.execute(select(func.coalesce(func.sum(ExpTransaction.amount), 0))).scalar_one()
    assert int(total) % EXP_PER_MERGED_PR == 0
    assert int(total) == 12
