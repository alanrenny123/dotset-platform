"""Backfill interruption and resume behaviour (spec Part 7.3).

An unauthenticated GitHub client has a 60 req/hr budget, so the first backfill
of ~131 PRs WILL be interrupted mid-run. The contract:

  * PRs processed before the interruption stay committed.
  * The PR that hit the limit is rolled back whole (savepoint) — no PR row
    without its commits.
  * The next run resumes with exactly the remaining PRs and completes.
  * Totals after resume are identical to an uninterrupted run.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select

from app.github_client import RateLimitError
from app.models import ExpTransaction, PullRequest, PullRequestCommit, TaskCompletion
from app.sync_service import SyncService
from tests.conftest import FakeGitHubClient, make_pr


class InterruptingClient(FakeGitHubClient):
    """Serves commits until `fail_after` commit calls, then raises."""

    def __init__(self, prs, commits, fail_after: int):
        super().__init__(prs=prs, commits=commits)
        self.fail_after = fail_after
        self.commit_calls = 0

    def iter_pr_commits(self, number: int):
        self.commit_calls += 1
        if self.commit_calls > self.fail_after:
            raise RateLimitError("rate limit exhausted", reset_at=None)
        yield from super().iter_pr_commits(number)


def _full_dataset() -> tuple[list, dict[int, list[str]]]:
    """10 merged PRs from one mapped student (Nidhin506 -> DE1),
    each declaring a real Week 1-3 curriculum task."""
    task_ids = ["G0.1", "G0.2", "G0.3", "G0.4", "B1.1", "B1.2", "A1.1", "B2.1", "S1.1", "P0.1"]
    prs = [
        make_pr(100 + i, author="Nidhin506", title=f"{tid} task {i + 1}")
        for i, tid in enumerate(task_ids)
    ]
    commits = {100 + i: [f"{tid} task {i + 1}"] for i, tid in enumerate(task_ids)}
    return prs, commits


def _totals(db) -> tuple[int, int, int, int]:
    exp = int(db.execute(select(func.coalesce(func.sum(ExpTransaction.amount), 0))).scalar_one())
    prs = db.execute(select(func.count(PullRequest.id))).scalar_one()
    commits = db.execute(select(func.count(PullRequestCommit.id))).scalar_one()
    completions = db.execute(select(func.count(TaskCompletion.id))).scalar_one()
    return exp, prs, commits, completions


def test_interrupted_backfill_resumes_without_loss(seeded_db):
    db = seeded_db
    prs, commits = _full_dataset()

    # --- run 1: rate limit hits after 4 PRs ------------------------------
    client = InterruptingClient(prs=prs, commits=commits, fail_after=4)
    result = SyncService(db, client=client).run()

    assert result.status == "partial"
    assert any("Rate limited" in e for e in result.errors)

    exp_mid, prs_mid, commits_mid, _ = _totals(db)
    assert prs_mid == 4, "exactly the 4 processed PRs must be committed"
    assert commits_mid == 4, "each committed PR must have its commit — no orphans"
    assert exp_mid == 16

    # Nothing half-written: every PR row has at least one commit.
    orphan = db.execute(
        select(PullRequest.id)
        .outerjoin(PullRequestCommit, PullRequestCommit.pr_id == PullRequest.id)
        .where(PullRequest.merged.is_(True), PullRequestCommit.id.is_(None))
    ).scalars().all()
    assert orphan == [], f"PR rows without commits: {orphan}"

    # --- run 2: resumes with the remaining 6 -----------------------------
    result2 = SyncService(db, client=FakeGitHubClient(prs=prs, commits=commits)).run()
    assert result2.status == "success"
    assert result2.new_prs == 6, "only the remaining PRs are new"
    assert result2.exp_transactions_created == 6, "6 remaining PRs pay once each"

    exp_full, prs_full, commits_full, completions = _totals(db)
    assert prs_full == 10
    assert commits_full == 10
    assert exp_full == 40, "10 merged PRs x 4 EXP"
    assert completions == 10

    # --- run 3: everything idempotent ------------------------------------
    result3 = SyncService(db, client=FakeGitHubClient(prs=prs, commits=commits)).run()
    assert result3.status == "success"
    assert result3.new_prs == 0
    assert result3.exp_transactions_created == 0
    assert _totals(db) == (40, 10, 10, 10)


def test_interrupted_run_totals_match_uninterrupted_run(seeded_db):
    """Same input, one run interrupted+resumed vs one clean run -> identical."""
    db = seeded_db
    prs, commits = _full_dataset()

    SyncService(db, client=InterruptingClient(prs, commits, fail_after=3)).run()
    SyncService(db, client=FakeGitHubClient(prs, commits)).run()
    resumed = _totals(db)

    # Wipe and run once cleanly.
    from sqlalchemy import delete

    for table in (TaskCompletion, ExpTransaction, PullRequestCommit, PullRequest):
        db.execute(delete(table))
    db.commit()

    SyncService(db, client=FakeGitHubClient(prs, commits)).run()
    clean = _totals(db)

    assert resumed == clean, f"resumed {resumed} != clean {clean}"
