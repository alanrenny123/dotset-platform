"""Feature 2 — week deadlines & on-time vs late tracking (advisory).

Contract verified against the real FastAPI app + PostgreSQL test DB:

  * admin can list weeks, set a deadline and clear it again — every write
    lands in ``audit_logs``
  * completed tasks classify as ``on_time`` (completed_at <= due_date,
    boundary inclusive), ``late`` (after) or ``no_deadline`` (week has no
    due_date — the state every seeded week starts in)
  * ``GET /api/students/{roll}`` exposes ``due_date``/``on_time``/``late``
    per week and ``completed_at``/``timeliness`` per completed task
  * ``GET /api/admin/reports/weekly/{n}`` (+ its CSV) carries per-student
    ``on_time_count``/``late_count``
  * the metric is ADVISORY: setting/clearing deadlines never changes EXP,
    task credit, streaks or any summary number
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import Cohort, CohortStatus, Student, Task, TaskCompletion, Week

DUE = "2026-11-05T23:59"
ON_TIME_AT = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)
EXACTLY_DUE = datetime(2026, 11, 5, 23, 59, tzinfo=timezone.utc)
LATE_AT = datetime(2026, 11, 10, 9, 0, tzinfo=timezone.utc)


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


def _week1_tasks(db) -> list[Task]:
    cohort = db.execute(select(Cohort).where(Cohort.status == CohortStatus.active)).scalar_one()
    return list(
        db.execute(
            select(Task)
            .join(Week, Week.id == Task.week_id)
            .where(Week.cohort_id == cohort.id, Week.week_number == 1)
            .order_by(Task.sort_order)
        ).scalars()
    )


def _credit(db, roll_no: str, task: Task, verified_at: datetime) -> None:
    """Manual completion with an explicit timestamp (no sync involved)."""
    stu = db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()
    db.add(
        TaskCompletion(
            student_id=stu.id, task_id=task.id, source="manual", verified_at=verified_at
        )
    )
    db.commit()


def _set_deadline(admin, week_number: int, due_date):
    resp = admin.put(
        f"/api/admin/weeks/{week_number}/deadline", json={"due_date": due_date}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _week(profile: dict, number: int) -> dict:
    return next(w for w in profile["week_progress"] if w["week_number"] == number)


# -- admin: list / set / clear + audit --------------------------------------


def test_weeks_list_and_deadline_set_clear_with_audit(admin_client):
    weeks = admin_client.get("/api/admin/weeks").json()
    assert len(weeks) == 15
    assert [w["week_number"] for w in weeks] == list(range(1, 16))
    assert all(w["due_date"] is None for w in weeks), "seeded weeks start with no deadline"

    # set
    body = _set_deadline(admin_client, 3, DUE)
    assert body["week_number"] == 3
    assert body["due_date"] is not None
    assert body["due_date"].startswith("2026-11-05T23:59")

    weeks = admin_client.get("/api/admin/weeks").json()
    assert weeks[2]["due_date"].startswith("2026-11-05T23:59")
    assert weeks[0]["due_date"] is None, "other weeks stay untouched"

    # clear
    body = _set_deadline(admin_client, 3, None)
    assert body["due_date"] is None
    weeks = admin_client.get("/api/admin/weeks").json()
    assert weeks[2]["due_date"] is None

    # both writes are audited (newest first — do not rely on order)
    entries = admin_client.get("/api/admin/audit?limit=200").json()["entries"]
    deadline_entries = [e for e in entries if e["action"] == "week.deadline.update"]
    assert len(deadline_entries) == 2, "set and clear must both be audited"
    assert all(e["entity"] == "weeks" for e in deadline_entries)
    befores = [e["before"] for e in deadline_entries]
    afters = [e["after"] for e in deadline_entries]
    # the set started from null; the clear recorded the previous datetime
    assert any("null" in b for b in befores)
    assert any("2026-11-05" in b for b in befores)
    assert any("2026-11-05" in a for a in afters)
    assert any("null" in a for a in afters)


def test_week_deadline_endpoints_require_auth(client):
    assert client.get("/api/admin/weeks").status_code == 401
    resp = client.put("/api/admin/weeks/1/deadline", json={"due_date": None})
    assert resp.status_code == 401
    # unknown week is a 404 for an authenticated admin, not a crash
    login = client.post(
        "/api/auth/login",
        json={"email": "admin@dotset.local", "password": "dotset-admin-change-me"},
    )
    assert login.status_code == 200
    assert client.put(
        "/api/admin/weeks/999/deadline", json={"due_date": None}
    ).status_code == 404


# -- public: on_time / late / no_deadline -----------------------------------


def test_completed_tasks_classify_on_time_late_and_boundary(admin_client, client, db):
    tasks = _week1_tasks(db)
    _credit(db, "DE1", tasks[0], ON_TIME_AT)       # well before the deadline
    _credit(db, "DE1", tasks[1], EXACTLY_DUE)      # exactly at it -> on_time
    _credit(db, "DE1", tasks[2], LATE_AT)          # after it -> late

    # No deadline yet: everything is no_deadline, counts are 0.
    profile = client.get("/api/students/DE1").json()
    w1 = _week(profile, 1)
    assert w1["due_date"] is None
    assert w1["on_time"] == 0 and w1["late"] == 0
    done = [t for t in w1["tasks"] if t["completed"]]
    assert len(done) == 3
    assert all(t["timeliness"] == "no_deadline" for t in done)
    assert all(t["completed_at"] is not None for t in done)

    _set_deadline(admin_client, 1, DUE)

    profile = client.get("/api/students/DE1").json()
    w1 = _week(profile, 1)
    assert w1["due_date"] is not None
    assert w1["on_time"] == 2 and w1["late"] == 1
    assert w1["completed"] == 3 and w1["pending"] == w1["total"] - 3

    by_id = {t["task_id"]: t for t in w1["tasks"] if t["completed"]}
    assert by_id[tasks[0].task_id]["timeliness"] == "on_time"
    assert by_id[tasks[1].task_id]["timeliness"] == "on_time", "boundary is inclusive"
    assert by_id[tasks[2].task_id]["timeliness"] == "late"

    # A week without a deadline keeps its own state (independent per week).
    w2 = _week(profile, 2)
    assert w2["due_date"] is None
    assert w2["on_time"] == 0 and w2["late"] == 0

    # Clearing the deadline reverts every task to no_deadline — counts drop,
    # but completions themselves are untouched.
    _set_deadline(admin_client, 1, None)
    profile = client.get("/api/students/DE1").json()
    w1 = _week(profile, 1)
    assert w1["due_date"] is None
    assert w1["on_time"] == 0 and w1["late"] == 0
    done = [t for t in w1["tasks"] if t["completed"]]
    assert len(done) == 3, "clearing a deadline must not remove completions"
    assert all(t["timeliness"] == "no_deadline" for t in done)


# -- admin: weekly report counts + CSV --------------------------------------


def test_weekly_report_carries_on_time_and_late_counts(admin_client, db):
    tasks = _week1_tasks(db)
    _credit(db, "DE1", tasks[0], ON_TIME_AT)
    _credit(db, "DE1", tasks[1], LATE_AT)
    _credit(db, "DE3", tasks[0], LATE_AT)
    # same follow-up every write path performs: rebuild the cached projections
    from app.sync_service import SyncService

    SyncService(db).recompute_projection()
    _set_deadline(admin_client, 1, DUE)

    report = admin_client.get("/api/admin/reports/weekly/1").json()
    assert report["due_date"] is not None
    rows = {r["roll_no"]: r for r in report["rows"]}
    assert rows["DE1"]["on_time_count"] == 1 and rows["DE1"]["late_count"] == 1
    assert rows["DE3"]["on_time_count"] == 0 and rows["DE3"]["late_count"] == 1
    assert rows["DE4"]["on_time_count"] == 0 and rows["DE4"]["late_count"] == 0

    # No deadline -> all punctuality counts collapse to 0 (advisory state).
    _set_deadline(admin_client, 1, None)
    report = admin_client.get("/api/admin/reports/weekly/1").json()
    assert report["due_date"] is None
    rows = {r["roll_no"]: r for r in report["rows"]}
    assert rows["DE1"]["on_time_count"] == 0 and rows["DE1"]["late_count"] == 0
    assert rows["DE1"]["completed_tasks"] > 0, "completion numbers stay intact"

    csv = admin_client.get("/api/admin/reports/weekly/1/csv").text
    header = csv.splitlines()[0]
    assert "On-Time,Late" in header
    assert header.index("EXP") < header.index("On-Time")


# -- the promise: advisory only ---------------------------------------------


def test_deadlines_never_change_exp_credit_or_streaks(admin_client, client, db):
    # Credit the task FIRST so the baselines below already include it — only
    # deadline writes happen after the snapshots.
    tasks = _week1_tasks(db)
    _credit(db, "DE1", tasks[0], LATE_AT)

    summary_before = client.get("/api/summary").json()
    board_before = client.get("/api/leaderboard").json()
    profile_before = client.get("/api/students/DE1").json()

    _set_deadline(admin_client, 1, DUE)
    _set_deadline(admin_client, 2, "2026-11-12T23:59")

    summary_after = client.get("/api/summary").json()
    board_after = client.get("/api/leaderboard").json()
    profile_after = client.get("/api/students/DE1").json()

    assert summary_after == summary_before, "summary must not move for a deadline"
    assert [(r["roll_no"], r["exp_total"], r["streak"]) for r in board_after["items"]] == [
        (r["roll_no"], r["exp_total"], r["streak"]) for r in board_before["items"]
    ], "EXP and Option 1 streaks are untouched"
    assert profile_after["student"]["exp_total"] == profile_before["student"]["exp_total"]
    assert profile_after["streak"] == profile_before["streak"]
    assert profile_after["remaining_tasks"] == profile_before["remaining_tasks"]

    # Clearing again is equally inert.
    _set_deadline(admin_client, 1, None)
    assert client.get("/api/summary").json() == summary_before
