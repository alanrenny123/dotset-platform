"""Feature 4 — post-launch commit/PR format compliance tracker (advisory).

Contract verified against the real FastAPI app + PostgreSQL test DB:

  * ``cutoff = NULL`` (the seeded default) grandfathers EVERY merged PR —
    compliant/non_compliant stay 0 and ``compliance_percent`` is None
  * ``merged_at < cutoff`` -> grandfathered (pre-launch history is never
    retroactively penalized); ``merged_at >= cutoff`` (boundary inclusive)
    is scored
  * post-cutoff PR is *compliant* when its title or a NON-merge commit
    message declares a valid cohort curriculum task id (merge boilerplate
    and non-curriculum ids like "Z9.9" never count)
  * ``PUT /api/admin/compliance/cutoff`` sets/clears the boundary, pins
    naive input to UTC, is admin-only and writes ``audit_logs``
  * ``GET /api/admin/students`` carries the four compliance fields +
    ``compliance_cutoff_at``; ``GET /api/students/{roll}`` carries
    compliant/non_compliant/percent on the profile
  * ADVISORY: setting the cutoff never changes EXP, streaks or summary
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import (
    Cohort,
    CohortStatus,
    PullRequest,
    PullRequestCommit,
    Student,
)

CUTOFF = "2026-12-01T00:00"
CUTOFF_AT = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
REPO = "StartwithDot/DATA_ENGINEERING_SPRINT-1"


@pytest.fixture()
def client(engine, db):
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def admin_client(client):
    resp = client.post(
        "/api/auth/login",
        json={"email": "admin@dotset.local", "password": "dotset-admin-change-me"},
    )
    assert resp.status_code == 200, resp.text
    return client


def _student(db, roll_no: str) -> Student:
    return db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()


def _make_pr(
    db,
    roll_no: str,
    number: int,
    *,
    title: str,
    merged_at: datetime,
    commits: tuple[str, ...] = (),
) -> None:
    """A mapped merged PR row with its commit messages (no GitHub involved)."""
    stu = _student(db, roll_no)
    pr = PullRequest(
        repo_full_name=REPO,
        pr_number=number,
        title=title,
        state="closed",
        merged=True,
        merged_at=merged_at,
        author_login=stu.github_username or "fixture-author",
        student_id=stu.id,
    )
    db.add(pr)
    db.flush()
    for i, message in enumerate(commits):
        db.add(
            PullRequestCommit(
                pr_id=pr.id,
                commit_sha=f"sha-{number}-{i}",
                message=message,
                author_login=stu.github_username,
                committed_at=merged_at,
            )
        )
    db.commit()


def _set_cutoff(admin, value) -> dict:
    resp = admin.put("/api/admin/compliance/cutoff", json={"compliance_cutoff_at": value})
    assert resp.status_code == 200, resp.text
    return resp.json()


def _de1(admin) -> dict:
    data = admin.get("/api/admin/students").json()
    return next(s for s in data["students"] if s["roll_no"] == "DE1")


# -- grandfathering ---------------------------------------------------------


def test_cutoff_none_grandfathers_every_pr(admin_client, db):
    """Seeded default (NULL cutoff): even perfectly-formatted PRs score 0/0."""
    _make_pr(db, "DE1", 901, title="Week 1 - G0.1 first commit",
             merged_at=datetime(2026, 12, 3, tzinfo=timezone.utc))
    _make_pr(db, "DE1", 902, title="random rambling",
             merged_at=datetime(2026, 12, 3, tzinfo=timezone.utc),
             commits=("G0.2 second task",))

    data = admin_client.get("/api/admin/students").json()
    assert data["compliance_cutoff_at"] is None

    de1 = next(s for s in data["students"] if s["roll_no"] == "DE1")
    assert de1["grandfathered_prs"] == 2
    assert de1["compliant_prs"] == 0 and de1["non_compliant_prs"] == 0
    assert de1["compliance_percent"] is None

    # public profile exposes the same all-grandfathered state
    profile = admin_client.get("/api/students/DE1").json()
    assert profile["compliant_prs"] == 0
    assert profile["non_compliant_prs"] == 0
    assert profile["compliance_percent"] is None


def test_pre_cutoff_pr_is_grandfathered(admin_client, db):
    _set_cutoff(admin_client, CUTOFF)
    # Pre-launch: even a PR with no declaration at all is never penalized.
    _make_pr(db, "DE1", 911, title="some historical work",
             merged_at=datetime(2026, 11, 30, 23, 59, tzinfo=timezone.utc))

    de1 = _de1(admin_client)
    assert de1["grandfathered_prs"] == 1
    assert de1["compliant_prs"] == 0 and de1["non_compliant_prs"] == 0
    assert de1["compliance_percent"] is None, "no post-cutoff PR -> None, not 0%"


def test_merged_at_equals_cutoff_is_scored(admin_client, db):
    """Boundary inclusive: merged_at == cutoff is post-cutoff, not grandfathered."""
    _set_cutoff(admin_client, CUTOFF)
    _make_pr(db, "DE1", 912, title="no task id here",
             merged_at=CUTOFF_AT)

    de1 = _de1(admin_client)
    assert de1["grandfathered_prs"] == 0
    assert de1["non_compliant_prs"] == 1
    assert de1["compliance_percent"] == 0.0


# -- post-cutoff scoring ----------------------------------------------------


def test_post_cutoff_compliant_vs_non_compliant(admin_client, db):
    _set_cutoff(admin_client, CUTOFF)
    after = datetime(2026, 12, 2, tzinfo=timezone.utc)

    # compliant via PR title (canonical id)
    _make_pr(db, "DE1", 921, title="Week 1 - G0.1 first commit", merged_at=after)
    # compliant via a NON-merge commit message (merge boilerplate filtered)
    _make_pr(
        db, "DE1", 922, title="work", merged_at=after,
        commits=("Merge branch 'week1' of github.com", "G0.2 snowflake login"),
    )
    # non-compliant: no declaration anywhere
    _make_pr(db, "DE1", 923, title="misc fixes", merged_at=after,
             commits=("tweak stuff", "Merge pull request #7 from x/y"))
    # non-compliant: id parses but is NOT in the curriculum ("Z9.9")
    _make_pr(db, "DE1", 924, title="Z9.9 invented task", merged_at=after)

    de1 = _de1(admin_client)
    assert de1["grandfathered_prs"] == 0
    assert de1["compliant_prs"] == 2
    assert de1["non_compliant_prs"] == 2
    assert de1["compliance_percent"] == 50.0

    profile = admin_client.get("/api/students/DE1").json()
    assert profile["compliant_prs"] == 2
    assert profile["non_compliant_prs"] == 2
    assert profile["compliance_percent"] == 50.0


def test_merge_commit_alone_never_makes_a_pr_compliant(admin_client, db):
    _set_cutoff(admin_client, CUTOFF)
    _make_pr(
        db, "DE2", 931, title="Merge branch 'feature' of github.com/x/y",
        merged_at=datetime(2026, 12, 2, tzinfo=timezone.utc),
        commits=("Merge pull request #3 from x/feature", "Merge branch 'main'"),
    )
    de2 = next(
        s for s in admin_client.get("/api/admin/students").json()["students"]
        if s["roll_no"] == "DE2"
    )
    assert de2["compliant_prs"] == 0
    assert de2["non_compliant_prs"] == 1
    assert de2["compliance_percent"] == 0.0


def test_unmapped_prs_are_not_scored(admin_client, db):
    """Only MAPPED merged PRs enter compliance — strangers are never blamed."""
    _set_cutoff(admin_client, CUTOFF)
    pr = PullRequest(
        repo_full_name=REPO,
        pr_number=941,
        title="no task id for a stranger",
        state="closed",
        merged=True,
        merged_at=datetime(2026, 12, 2, tzinfo=timezone.utc),
        author_login="stranger-account",
        student_id=None,
    )
    db.add(pr)
    db.commit()

    data = admin_client.get("/api/admin/students").json()
    assert sum(
        s["compliant_prs"] + s["non_compliant_prs"] + s["grandfathered_prs"]
        for s in data["students"]
    ) == 0


# -- admin endpoint: set / clear + audit ------------------------------------


def test_put_cutoff_set_clear_audit_and_auth(admin_client, db):
    # set (naive datetime-local string pinned to UTC)
    body = _set_cutoff(admin_client, CUTOFF)
    assert datetime.fromisoformat(
        body["compliance_cutoff_at"].replace("Z", "+00:00")
    ) == CUTOFF_AT
    assert datetime.fromisoformat(
        admin_client.get("/api/admin/students").json()["compliance_cutoff_at"].replace("Z", "+00:00")
    ) == CUTOFF_AT

    # clear
    body = _set_cutoff(admin_client, None)
    assert body["compliance_cutoff_at"] is None
    assert admin_client.get("/api/admin/students").json()["compliance_cutoff_at"] is None

    # both writes audited (newest first — do not rely on order)
    entries = admin_client.get("/api/admin/audit?limit=200").json()["entries"]
    hits = [e for e in entries if e["action"] == "compliance.cutoff.update"]
    assert len(hits) == 2, "set and clear must both be audited"
    assert all(e["entity"] == "cohorts" for e in hits)

    befores = [json.loads(e["before"])["compliance_cutoff_at"] for e in hits]
    afters = [json.loads(e["after"])["compliance_cutoff_at"] for e in hits]
    assert any(b is None for b in befores), "first write starts from NULL"
    assert any(b is not None for b in befores), "clear records the previous value"
    assert any(a == "2026-12-01 00:00:00+00:00" for a in afters), "naive input pinned to UTC"
    assert any(a is None for a in afters), "clear writes NULL"


def test_cutoff_is_admin_only(client, db):
    """Anonymous 401; a review lead gets 403 — the boundary is admin-only."""
    from app.models import User, UserRole
    from app.security import hash_password

    assert client.put(
        "/api/admin/compliance/cutoff", json={"compliance_cutoff_at": CUTOFF}
    ).status_code == 401

    db.add(
        User(
            email="lead@dotset.local",
            password_hash=hash_password("lead-password-123"),
            role=UserRole.lead,
        )
    )
    db.commit()
    resp = client.post(
        "/api/auth/login",
        json={"email": "lead@dotset.local", "password": "lead-password-123"},
    )
    assert resp.status_code == 200, resp.text
    assert client.put(
        "/api/admin/compliance/cutoff", json={"compliance_cutoff_at": CUTOFF}
    ).status_code == 403


# -- advisory invariance -----------------------------------------------------


def test_compliance_is_advisory(admin_client, client, db):
    """Cutoff writes never move EXP, streaks or summaries."""
    _make_pr(db, "DE1", 951, title="Week 1 - G0.1 first commit",
             merged_at=datetime(2026, 12, 2, tzinfo=timezone.utc))
    _make_pr(db, "DE1", 952, title="no format",
             merged_at=datetime(2026, 12, 2, tzinfo=timezone.utc))

    summary_before = client.get("/api/summary").json()
    board_before = client.get("/api/leaderboard").json()
    profile_before = client.get("/api/students/DE1").json()
    assert profile_before["compliance_percent"] is None, "no cutoff yet -> all grandfathered"

    _set_cutoff(admin_client, CUTOFF)

    assert client.get("/api/summary").json() == summary_before, "summary must not move for a cutoff"
    assert [
        (r["roll_no"], r["exp_total"], r["streak"])
        for r in client.get("/api/leaderboard").json()["items"]
    ] == [
        (r["roll_no"], r["exp_total"], r["streak"]) for r in board_before["items"]
    ]
    profile_after = client.get("/api/students/DE1").json()
    assert profile_after["student"]["exp_total"] == profile_before["student"]["exp_total"]
    assert profile_after["streak"] == profile_before["streak"]
    assert profile_after["remaining_tasks"] == profile_before["remaining_tasks"]

    # the metric itself did move: 1 compliant / 1 non-compliant
    assert profile_after["compliance_percent"] == 50.0
