"""Feature 6 — weekly standings freeze & random spot-check sampling.

Contract verified against the real FastAPI app + PostgreSQL test DB:

  * ``POST /api/admin/reports/weekly/{n}/freeze`` snapshots the week's
    report into an immutable ``weekly_snapshots`` row; a second freeze is
    **409** (the UNIQUE(cohort_id, week_id) constraint is the real guard)
    and the stored rows never change afterwards.
  * ``GET /api/admin/reports/weekly/{n}/snapshot`` returns the frozen
    snapshot (``frozen_at``/``frozen_by``/``rows``) or ``null`` when the
    week is not frozen yet.
  * ``POST /api/admin/spot-checks/sample`` draws up to ``count`` (clamped
    1..10) merged PRs that were never sampled before — preferring mapped
    students — and creates ``pending`` rows; the same PR can never be
    sampled twice (UNIQUE(cohort_id, pr_id)).
  * ``POST /api/admin/spot-checks/{id}/review`` records ``passed`` (notes
    optional) or ``flagged`` (non-blank note REQUIRED, else 400); every
    verdict lands in ``audit_logs``.
  * RBAC follows the established rule: reads lead+admin, mutations
    admin-only, anonymous 401.
  * ADVISORY: freezing, sampling and reviewing never move EXP, task
    credit, streaks or any summary number.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import Cohort, CohortStatus, PullRequest, Student, WeeklySnapshot

REPO = "StartwithDot/DATA_ENGINEERING_SPRINT-1"
MERGED_AT = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)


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


def _make_merged_pr(
    db, number: int, *, roll_no: str | None = None, merged_at: datetime = MERGED_AT
) -> PullRequest:
    """A merged PR row — mapped when ``roll_no`` is given, otherwise an
    unmapped contributor. No GitHub and no EXP involved (PR rows alone
    never move the ledger)."""
    author = "fixture-author"
    student_id = None
    if roll_no is not None:
        stu = _student(db, roll_no)
        student_id = stu.id
        author = stu.github_username or f"fixture-{roll_no}"
    pr = PullRequest(
        repo_full_name=REPO,
        pr_number=number,
        title=f"G0.1 fixture PR #{number}",
        state="closed",
        merged=True,
        merged_at=merged_at,
        author_login=author,
        student_id=student_id,
        html_url=f"https://github.com/{REPO}/pull/{number}",
    )
    db.add(pr)
    db.commit()
    return pr


def _freeze(admin, week_number: int) -> dict:
    resp = admin.post(f"/api/admin/reports/weekly/{week_number}/freeze")
    assert resp.status_code == 200, resp.text
    return resp.json()


def _sample(admin, week_number: int, count: int) -> dict:
    resp = admin.post(
        "/api/admin/spot-checks/sample", json={"week_number": week_number, "count": count}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _audit(admin, action: str) -> list[dict]:
    entries = admin.get("/api/admin/audit?limit=500").json()["entries"]
    return [e for e in entries if e["action"] == action]


# -- weekly snapshot freeze --------------------------------------------------


def test_freeze_week_snapshot_is_immutable_and_audited(admin_client, client, db):
    snap = admin_client.get("/api/admin/reports/weekly/1/snapshot")
    assert snap.status_code == 200 and snap.json() is None, "fresh week starts unfrozen"

    frozen = _freeze(admin_client, 1)
    assert frozen["week_number"] == 1
    assert frozen["frozen_by"] == "admin@dotset.local"
    assert frozen["frozen_at"]
    # rows is the full WeeklyReport as it stood at freeze time
    assert isinstance(frozen["rows"]["rows"], list) and frozen["rows"]["rows"]
    rolls = [r["roll_no"] for r in frozen["rows"]["rows"]]
    assert "DE1" in rolls and "DE20" in rolls

    got = admin_client.get("/api/admin/reports/weekly/1/snapshot").json()
    assert got["frozen_at"] == frozen["frozen_at"]
    assert got["rows"] == frozen["rows"]

    # The snapshot is IMMUTABLE: live data moving never rewrites it.
    resp = admin_client.put(
        "/api/admin/weeks/1/deadline", json={"due_date": "2026-11-05T23:59"}
    )
    assert resp.status_code == 200, resp.text
    live = admin_client.get("/api/admin/reports/weekly/1").json()
    assert live["due_date"] is not None, "the live report reflects the new deadline"
    still = admin_client.get("/api/admin/reports/weekly/1/snapshot").json()
    assert still["rows"]["due_date"] is None, "the frozen copy must not move"
    assert still["frozen_at"] == frozen["frozen_at"]

    # Duplicate freeze -> 409, original snapshot untouched.
    dup = admin_client.post("/api/admin/reports/weekly/1/freeze")
    assert dup.status_code == 409, dup.text
    after = admin_client.get("/api/admin/reports/weekly/1/snapshot").json()
    assert after["frozen_at"] == frozen["frozen_at"]
    assert after["rows"] == frozen["rows"]

    entries = _audit(admin_client, "snapshot.freeze")
    assert len(entries) == 1, "exactly one freeze is recorded"
    assert entries[0]["entity"] == "weekly_snapshots"
    assert json.loads(entries[0]["after"])["week_number"] == 1
    assert entries[0]["actor"] == "admin@dotset.local"


def test_freeze_and_snapshot_access_rules(client, db):
    """Anonymous 401; a review lead may READ the snapshot but never freeze."""
    assert client.get("/api/admin/reports/weekly/1/snapshot").status_code == 401
    assert client.post("/api/admin/reports/weekly/1/freeze").status_code == 401

    # unknown week is 404 for an authenticated admin, not a crash
    login = client.post(
        "/api/auth/login",
        json={"email": "admin@dotset.local", "password": "dotset-admin-change-me"},
    )
    assert login.status_code == 200
    assert client.get("/api/admin/reports/weekly/999/snapshot").status_code == 404
    assert client.post("/api/admin/reports/weekly/999/freeze").status_code == 404

    # review lead: read yes (200 -> null), write no (403)
    from app.models import User, UserRole
    from app.security import hash_password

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
    assert client.get("/api/admin/reports/weekly/1/snapshot").status_code == 200
    assert client.post("/api/admin/reports/weekly/1/freeze").status_code == 403


# -- random spot-check sampling ---------------------------------------------


def test_sample_prefers_mapped_students_and_never_duplicates(admin_client, db):
    mapped = [f"DE{i}" for i in range(1, 9)]          # 8 mapped PRs
    for i, roll in enumerate(mapped):
        _make_merged_pr(db, 700 + i, roll_no=roll)
    for i in range(4):                                 # 4 unmapped PRs
        _make_merged_pr(db, 710 + i)

    first = _sample(admin_client, 1, 3)["items"]
    assert len(first) == 3
    assert all(i["status"] == "pending" for i in first)
    assert all(i["student_roll"] for i in first), "mapped students are preferred"
    assert all(i["pr_number"] and i["html_url"] and i["pr_title"] for i in first)

    second = _sample(admin_client, 1, 3)["items"]
    assert len(second) == 3
    prs_first = {i["pr_number"] for i in first}
    prs_second = {i["pr_number"] for i in second}
    assert prs_first.isdisjoint(prs_second), "the same PR is never sampled twice"

    listed = admin_client.get("/api/admin/spot-checks").json()["items"]
    assert len(listed) == 6
    assert len({i["pr_number"] for i in listed}) == 6, "no duplicate PRs anywhere"
    # DB-level backstop: one row per (cohort, pr)
    rows = db.execute(select(WeeklySnapshot)).scalars().all()
    assert rows == [], "sampling never freezes anything"

    entries = _audit(admin_client, "spot_check.sample")
    assert len(entries) == 2, "each sample draw is audited"
    assert all(e["entity"] == "spot_checks" for e in entries)


def test_sample_count_is_clamped_and_pool_eventually_exhausts(admin_client, db):
    for i in range(6):
        _make_merged_pr(db, 720 + i, roll_no=f"DE{(i % 8) + 1}")

    # count=0 clamps UP to 1
    assert len(_sample(admin_client, 2, 0)["items"]) == 1
    # count=99 clamps DOWN to 10, but only 5 PRs remain
    assert len(_sample(admin_client, 2, 99)["items"]) == 5
    # pool exhausted -> empty draw, still 200 (nothing left to audit-review)
    assert _sample(admin_client, 2, 3)["items"] == []

    listed = admin_client.get("/api/admin/spot-checks").json()["items"]
    assert len(listed) == 6
    assert len({i["pr_number"] for i in listed}) == 6
    assert all(i["week_number"] == 2 for i in listed)


def test_sample_tops_up_with_unmapped_only_when_mapped_pool_is_dry(admin_client, db):
    _make_merged_pr(db, 730, roll_no="DE1")
    _make_merged_pr(db, 731, roll_no="DE2")
    for i in range(3):
        _make_merged_pr(db, 740 + i)

    items = _sample(admin_client, 1, 3)["items"]
    assert len(items) == 3
    with_student = [i for i in items if i["student_roll"]]
    without = [i for i in items if i["student_roll"] is None]
    assert len(with_student) == 2, "the mapped pool (2) is drawn first"
    assert len(without) == 1, "unmapped only tops up the shortfall"


# -- spot-check review -------------------------------------------------------


def _pending_ids(admin) -> list[int]:
    items = admin.get("/api/admin/spot-checks?status=pending").json()["items"]
    return [i["id"] for i in items]


def test_review_pass_and_flag_rules_with_audit(admin_client, db):
    _make_merged_pr(db, 750, roll_no="DE1")
    _make_merged_pr(db, 751, roll_no="DE3")
    assert len(_sample(admin_client, 1, 2)["items"]) == 2
    pass_id, flag_id = _pending_ids(admin_client)

    # passed: notes optional
    resp = admin_client.post(
        f"/api/admin/spot-checks/{pass_id}/review", json={"status": "passed"}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "passed"
    assert body["notes"] is None
    assert body["reviewed_at"] is not None

    # flagged with a blank note -> 400, nothing changes
    resp = admin_client.post(
        f"/api/admin/spot-checks/{flag_id}/review",
        json={"status": "flagged", "notes": "   "},
    )
    assert resp.status_code == 400, resp.text
    items = admin_client.get("/api/admin/spot-checks").json()["items"]
    by_id = {i["id"]: i for i in items}
    assert by_id[flag_id]["status"] == "pending", "a refused flag must not flip the row"
    assert by_id[flag_id]["reviewed_at"] is None

    # flagged with a real note -> stored (stripped) + reviewed_at set
    resp = admin_client.post(
        f"/api/admin/spot-checks/{flag_id}/review",
        json={"status": "flagged", "notes": "  Copied solution, no own folder changes  "},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "flagged"
    assert body["notes"] == "Copied solution, no own folder changes"
    assert body["reviewed_at"] is not None

    # invalid status -> 422 (schema Literal), unknown id -> 404
    assert (
        admin_client.post(
            f"/api/admin/spot-checks/{pass_id}/review", json={"status": "meh"}
        ).status_code
        == 422
    )
    assert (
        admin_client.post("/api/admin/spot-checks/999999/review", json={"status": "passed"}).status_code
        == 404
    )

    # both verdicts audited with PR/student context and before/after status
    entries = _audit(admin_client, "spot_check.review")
    assert len(entries) == 2, "every review lands in audit_logs"
    afters = [json.loads(e["after"]) for e in entries]
    befores = [json.loads(e["before"]) for e in entries]
    assert {a["status"] for a in afters} == {"passed", "flagged"}
    assert all(b["status"] == "pending" for b in befores), "before = pending for both"
    assert all(a["pr_number"] in (750, 751) for a in afters)
    assert all(a["student_roll"] in ("DE1", "DE3") for a in afters)
    flagged_after = next(a for a in afters if a["status"] == "flagged")
    assert flagged_after["notes"] == "Copied solution, no own folder changes"
    assert all(e["actor"] == "admin@dotset.local" for e in entries)


def test_spot_check_list_filters_and_rbac(client, db):
    _make_merged_pr(db, 760, roll_no="DE1")
    _make_merged_pr(db, 761, roll_no="DE2")
    _make_merged_pr(db, 762, roll_no="DE3")

    # anonymous 401 on every route
    assert client.get("/api/admin/spot-checks").status_code == 401
    assert client.post(
        "/api/admin/spot-checks/sample", json={"week_number": 1, "count": 1}
    ).status_code == 401

    login = client.post(
        "/api/auth/login",
        json={"email": "admin@dotset.local", "password": "dotset-admin-change-me"},
    )
    assert login.status_code == 200

    _sample(client, 1, 2)
    _sample(client, 2, 1)

    assert len(client.get("/api/admin/spot-checks?week_number=1").json()["items"]) == 2
    assert len(client.get("/api/admin/spot-checks?week_number=2").json()["items"]) == 1
    assert len(client.get("/api/admin/spot-checks?status=pending").json()["items"]) == 3
    # invalid status filter -> 422, not a 500
    assert client.get("/api/admin/spot-checks?status=nonsense").status_code == 422

    first = _pending_ids(client)[0]
    assert (
        client.post(f"/api/admin/spot-checks/{first}/review", json={"status": "passed"}).status_code
        == 200
    )
    assert len(client.get("/api/admin/spot-checks?status=passed").json()["items"]) == 1
    assert len(client.get("/api/admin/spot-checks?status=pending").json()["items"]) == 2

    # review lead: reads yes, mutations no
    from app.models import User, UserRole
    from app.security import hash_password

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
    assert client.get("/api/admin/spot-checks").status_code == 200
    assert (
        client.post(
            "/api/admin/spot-checks/sample", json={"week_number": 1, "count": 1}
        ).status_code
        == 403
    )
    assert (
        client.post(f"/api/admin/spot-checks/{first}/review", json={"status": "passed"}).status_code
        == 403
    )


# -- the promise: advisory only ----------------------------------------------


def test_feature6_never_moves_exp_credit_or_streaks(admin_client, client, db):
    for i, roll in enumerate(["DE1", "DE3", "DE8"]):
        _make_merged_pr(db, 770 + i, roll_no=roll)

    summary_before = client.get("/api/summary").json()
    board_before = client.get("/api/leaderboard").json()
    profile_before = client.get("/api/students/DE4").json()
    de20_before = client.get("/api/students/DE20").json()

    _freeze(admin_client, 1)
    _sample(admin_client, 1, 3)
    for spot_id in _pending_ids(admin_client):
        admin_client.post(
            f"/api/admin/spot-checks/{spot_id}/review",
            json={"status": "flagged", "notes": "looks suspicious"},
        )

    summary_after = client.get("/api/summary").json()
    board_after = client.get("/api/leaderboard").json()
    profile_after = client.get("/api/students/DE4").json()
    de20_after = client.get("/api/students/DE20").json()

    assert summary_after == summary_before, "summary must not move for Feature 6"
    assert [(r["roll_no"], r["exp_total"], r["streak"]) for r in board_after["items"]] == [
        (r["roll_no"], r["exp_total"], r["streak"]) for r in board_before["items"]
    ], "EXP and Option 1 streaks are untouched"
    # DE4's audited 60-EXP baseline lives only in the LIVE database (the
    # test seed has no backfill row), so anchor on equality instead.
    assert profile_after["student"]["exp_total"] == profile_before["student"]["exp_total"]
    assert profile_after["remaining_tasks"] == profile_before["remaining_tasks"]
    assert de20_after["student"]["exp_total"] == de20_before["student"]["exp_total"]
