"""Feature 3 — inactivity / "silent dropout" radar.

Pure PostgreSQL data, zero GitHub API calls. Contract verified here:

  * status boundaries: active (<=7d), slowing (8-14d), at_risk (>14d or
    mapped with no activity ever), unmapped (no username & no activity)
  * last activity = max(merged PR merged_at, completion verified_at), so a
    student like DE4 (github_username = NULL, backfilled completions) shows
    real activity instead of looking dropped out
  * exposed on GET /api/admin/students (+ activity_counts) and on
    GET /api/reports/weekly/{n} and its CSV
  * advisory only: the radar never touches EXP, streaks or deadlines
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.activity import classify_activity
from app.main import app
from app.models import (
    Cohort,
    CohortStatus,
    PullRequest,
    Student,
    Task,
    TaskCompletion,
    Week,
)

NOW = datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)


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


def _merge_pr(db, roll_no: str, number: int, merged_at: datetime) -> None:
    stu = _student(db, roll_no)
    db.add(
        PullRequest(
            repo_full_name="StartwithDot/DATA_ENGINEERING_SPRINT-1",
            pr_number=number,
            title=f"activity fixture PR {number}",
            state="closed",
            merged=True,
            merged_at=merged_at,
            author_login=stu.github_username or "fixture-author",
            student_id=stu.id,
        )
    )
    db.commit()


def _credit(db, roll_no: str, task_index: int, verified_at: datetime) -> None:
    """Manual completion with an explicit timestamp (the DE4 backfill path)."""
    stu = _student(db, roll_no)
    cohort = db.execute(select(Cohort).where(Cohort.status == CohortStatus.active)).scalar_one()
    task = (
        db.execute(
            select(Task)
            .join(Week, Week.id == Task.week_id)
            .where(Week.cohort_id == cohort.id, Week.week_number == 1)
            .order_by(Task.sort_order)
            .offset(task_index)
            .limit(1)
        )
        .scalars()
        .first()
    )
    assert task is not None, "seeded curriculum must have week-1 tasks"
    db.add(
        TaskCompletion(
            student_id=stu.id, task_id=task.id, source="manual", verified_at=verified_at
        )
    )
    db.commit()


def _days_ago(n: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=n)


# -- pure rule: boundaries --------------------------------------------------


def test_classify_activity_boundaries():
    # idle days: <= 7 active, 8..14 slowing, > 14 at_risk
    assert classify_activity("u", NOW - timedelta(days=7), NOW) == (7, "active")
    assert classify_activity("u", NOW - timedelta(days=8), NOW) == (8, "slowing")
    assert classify_activity("u", NOW - timedelta(days=14), NOW) == (14, "slowing")
    assert classify_activity("u", NOW - timedelta(days=15), NOW) == (15, "at_risk")
    assert classify_activity("u", NOW - timedelta(days=90), NOW) == (90, "at_risk")

    # no activity ever
    assert classify_activity(None, None, NOW) == (None, "unmapped")
    assert classify_activity("mapped-user", None, NOW) == (None, "at_risk")

    # an unmapped student WITH activity is not "unmapped" — it classifies
    # purely by age of that activity (the DE4 rule).
    assert classify_activity(None, NOW - timedelta(days=3), NOW) == (3, "active")
    assert classify_activity(None, NOW - timedelta(days=30), NOW) == (30, "at_risk")

    # future timestamps (clock skew) clamp to 0 days, still active
    assert classify_activity("u", NOW + timedelta(hours=2), NOW) == (0, "active")


# -- admin students endpoint ------------------------------------------------


def test_admin_students_baseline_counts(admin_client):
    """Fresh seed: 11 mapped students with no activity = at_risk, the 8
    students without a github_username = unmapped, nobody active/slowing."""
    data = admin_client.get("/api/admin/students").json()

    assert data["activity_counts"] == {
        "active": 0,
        "slowing": 0,
        "at_risk": 11,
        "unmapped": 8,
    }
    assert sum(data["activity_counts"].values()) == len(data["students"]) == 19
    for s in data["students"]:
        assert s["last_activity_at"] is None
        assert s["days_since_last_activity"] is None
        expected = "at_risk" if s["github_username"] else "unmapped"
        assert s["activity_status"] == expected


def test_admin_students_radar_from_prs_and_completions(admin_client, db):
    # DE1: merged PR 3 days ago -> active
    _merge_pr(db, "DE1", 901, _days_ago(3))
    # DE2: merged PR 10 days ago -> slowing
    _merge_pr(db, "DE2", 902, _days_ago(10))
    # DE3: merged PR 20 days ago -> at_risk
    _merge_pr(db, "DE3", 903, _days_ago(20))
    # DE4: NO username, NO activity -> unmapped (checked below via baseline)

    data = admin_client.get("/api/admin/students").json()
    by_roll = {s["roll_no"]: s for s in data["students"]}

    assert by_roll["DE1"]["activity_status"] == "active"
    assert by_roll["DE1"]["days_since_last_activity"] == 3
    assert by_roll["DE1"]["last_activity_at"] is not None

    assert by_roll["DE2"]["activity_status"] == "slowing"
    assert by_roll["DE2"]["days_since_last_activity"] == 10

    assert by_roll["DE3"]["activity_status"] == "at_risk"
    assert by_roll["DE3"]["days_since_last_activity"] == 20

    assert by_roll["DE5"]["activity_status"] == "at_risk", "mapped + no activity"
    assert by_roll["DE5"]["last_activity_at"] is None
    assert by_roll["DE4"]["activity_status"] == "unmapped", "no username + no activity"

    counts = data["activity_counts"]
    assert counts["active"] == 1 and counts["slowing"] == 1
    # baseline 11 at_risk - DE1 (active) - DE2 (slowing) = 9; DE3 stays at_risk
    assert counts["at_risk"] == 9 and counts["unmapped"] == 8
    assert sum(counts.values()) == 19


def test_de4_task_completion_only_activity_is_not_inactive(admin_client, db):
    """DE4 has github_username = NULL but backfilled completions: the radar
    must read TaskCompletion.verified_at instead of calling it dropped out."""
    _credit(db, "DE4", 0, _days_ago(5))

    data = admin_client.get("/api/admin/students").json()
    de4 = next(s for s in data["students"] if s["roll_no"] == "DE4")

    assert de4["github_username"] is None
    assert de4["last_activity_at"] is not None, "backfill must count as activity"
    assert de4["days_since_last_activity"] == 5
    assert de4["activity_status"] == "active"
    assert data["activity_counts"]["active"] == 1
    assert data["activity_counts"]["unmapped"] == 7, "only username-less *and* silent"


def test_latest_activity_wins_across_prs_and_completions(admin_client, db):
    """max(merged_at, verified_at): an old PR + a fresh credit stays active."""
    _merge_pr(db, "DE6", 906, _days_ago(40))
    _credit(db, "DE6", 1, _days_ago(2))

    data = admin_client.get("/api/admin/students").json()
    de6 = next(s for s in data["students"] if s["roll_no"] == "DE6")
    assert de6["activity_status"] == "active"
    assert de6["days_since_last_activity"] == 2

    # and the reverse: fresh PR beats an old completion
    _merge_pr(db, "DE8", 908, _days_ago(1))
    _credit(db, "DE8", 2, _days_ago(30))
    data = admin_client.get("/api/admin/students").json()
    de8 = next(s for s in data["students"] if s["roll_no"] == "DE8")
    assert de8["activity_status"] == "active"
    assert de8["days_since_last_activity"] == 1


def test_radar_is_read_only(admin_client, client, db):
    """The radar must not move EXP, streaks or deadlines."""
    _merge_pr(db, "DE1", 911, _days_ago(3))
    summary_before = client.get("/api/summary").json()
    board_before = client.get("/api/leaderboard").json()

    admin_client.get("/api/admin/students")
    admin_client.get("/api/admin/reports/weekly/1")

    assert client.get("/api/summary").json() == summary_before
    assert [(r["roll_no"], r["exp_total"], r["streak"]) for r in client.get("/api/leaderboard").json()["items"]] == [
        (r["roll_no"], r["exp_total"], r["streak"]) for r in board_before["items"]
    ]


# -- weekly report + CSV ----------------------------------------------------


def test_weekly_report_carries_activity_and_csv(admin_client, db):
    _merge_pr(db, "DE1", 921, _days_ago(3))     # active
    _merge_pr(db, "DE2", 922, _days_ago(10))    # slowing

    report = admin_client.get("/api/admin/reports/weekly/1").json()
    rows = {r["roll_no"]: r for r in report["rows"]}
    assert len(rows) == 19
    assert rows["DE1"]["activity_status"] == "active"
    assert rows["DE1"]["days_since_last_activity"] == 3
    assert rows["DE2"]["activity_status"] == "slowing"
    assert rows["DE4"]["activity_status"] == "unmapped"
    assert rows["DE4"]["days_since_last_activity"] is None
    assert rows["DE5"]["activity_status"] == "at_risk"

    csv = admin_client.get("/api/admin/reports/weekly/1/csv").text
    lines = csv.splitlines()
    header = lines[0]
    assert "Activity,Days Idle" in header
    assert header.index("Late") < header.index("Activity")
    de1_line = next(line for line in lines[1:] if line.startswith("DE1,"))
    assert de1_line.endswith(",active,3")
    de4_line = next(line for line in lines[1:] if line.startswith("DE4,"))
    assert de4_line.endswith(",unmapped,")
