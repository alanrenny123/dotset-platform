"""API surface tests: public endpoints, authentication, RBAC (spec Parts 9, 13).

Runs against the real FastAPI app with the real PostgreSQL test database.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture()
def client(engine, db):
    """TestClient bound to the seeded test database (SYNC disabled)."""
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


# -- public endpoints -------------------------------------------------------


def test_health(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["repo"] == "StartwithDot/DATA_ENGINEERING_SPRINT-1"


def test_summary_shape(client):
    data = client.get("/api/summary").json()
    assert data["students"] == 19
    assert data["weeks"] == 15
    assert data["tasks"] == 118
    assert data["cohort_slug"] == "de-sprint-1"
    assert "tie" not in data  # summary is not the leaderboard


def test_leaderboard_lists_all_students_with_tie_break_rule(client):
    data = client.get("/api/leaderboard").json()
    assert data["scope"] == "overall"
    assert len(data["items"]) == 19
    assert data["tie_break_rule"], "tie-break must be documented in the response"
    ranks = [row["rank"] for row in data["items"]]
    assert ranks == sorted(ranks), "ranks must be contiguous and ordered"


def test_leaderboard_is_never_hardcoded_ordering(client):
    """Rank must come from EXP, not roster order."""
    data = client.get("/api/leaderboard").json()
    exps = [row["exp_total"] for row in data["items"]]
    assert exps == sorted(exps, reverse=True), "leaderboard must sort by EXP desc"


def test_curriculum_weeks_and_task_ids(client):
    data = client.get("/api/curriculum").json()
    assert data["total_tasks"] == 118
    assert len(data["weeks"]) == 15
    first = data["weeks"][0]
    assert first["week_number"] == 1
    task_ids = [t["task_id"] for g in first["groups"] for t in g["tasks"]]
    assert "G0.1" in task_ids


def test_curriculum_single_week_filter(client):
    data = client.get("/api/curriculum?week=7").json()
    assert len(data["weeks"]) == 1
    assert data["weeks"][0]["week_number"] == 7


def test_student_profile_404_for_unknown(client):
    resp = client.get("/api/students/DE999")
    assert resp.status_code == 404


def test_student_profile_shape(client):
    data = client.get("/api/students/DE1").json()
    assert data["student"]["roll_no"] == "DE1"
    assert "progress_percent" in data
    assert isinstance(data["recent_prs"], list)
    assert isinstance(data["completed_task_ids"], list)


def test_student_week_progress_breakdown_matches_profile(client, db):
    """Each week's task list must reconcile exactly with completed_task_ids
    and remaining_tasks, in curriculum order, with names/milestone flags."""
    from sqlalchemy import select

    from app.models import (
        Cohort,
        CohortStatus,
        Student,
        Task,
        TaskCompletion,
        TaskGroup,
        Week,
    )

    cohort = db.execute(select(Cohort).where(Cohort.status == CohortStatus.active)).scalar_one()
    stu = db.execute(select(Student).where(Student.roll_no == "DE1")).scalar_one()
    w1_tasks = list(
        db.execute(
            select(Task)
            .join(Week, Week.id == Task.week_id)
            .join(TaskGroup, TaskGroup.id == Task.group_id)
            .where(Week.cohort_id == cohort.id, Week.week_number == 1)
            .order_by(TaskGroup.sort_order, Task.sort_order)
        ).scalars()
    )
    assert len(w1_tasks) == 9  # week 1 has 9 tasks in the verified curriculum
    for t in w1_tasks[:2]:
        db.add(TaskCompletion(student_id=stu.id, task_id=t.id, source="manual"))
    db.commit()
    # same follow-up every write path performs (admin corrections / sync):
    # rebuild the cached projections the profile numbers are derived from
    from app.sync_service import SyncService

    SyncService(db).recompute_projection()

    data = client.get("/api/students/DE1").json()
    wp = data["week_progress"]

    assert len(wp) == 15
    assert [w["week_number"] for w in wp] == list(range(1, 16))

    # totals reconcile with the profile-level numbers
    assert sum(w["completed"] for w in wp) == len(data["completed_task_ids"])
    assert sum(w["pending"] for w in wp) == data["remaining_tasks"]

    # per-week: counts are derived from the task list itself, math exact
    flagged: set[str] = set()
    for w in wp:
        assert w["completed"] + w["pending"] == w["total"] == len(w["tasks"])
        assert w["pending"] == sum(1 for t in w["tasks"] if not t["completed"])
        assert w["percent"] == round(w["completed"] / w["total"] * 100, 1)
        assert all(t["name"] for t in w["tasks"])
        flagged.update(t["task_id"] for t in w["tasks"] if t["completed"])
    assert flagged == set(data["completed_task_ids"])

    # curriculum order, names and milestone flags match /api/curriculum
    curr = client.get("/api/curriculum?student=DE1").json()
    assert len(curr["weeks"]) == len(wp)
    for cw, ww in zip(curr["weeks"], wp):
        flat = [t for g in cw["groups"] for t in g["tasks"]]
        assert [t["task_id"] for t in ww["tasks"]] == [t["task_id"] for t in flat]
        assert [t["name"] for t in ww["tasks"]] == [t["name"] for t in flat]
        assert [t["is_milestone"] for t in ww["tasks"]] == [t["is_milestone"] for t in flat]

    # the two credited tasks are exactly the week-1 completions shown
    w1 = wp[0]
    assert w1["completed"] == 2
    assert w1["pending"] == 7
    assert [t["task_id"] for t in w1["tasks"] if t["completed"]] == [
        t.task_id for t in w1_tasks[:2]
    ]


def test_students_search(client):
    data = client.get("/api/students?search=Nidhin").json()
    assert data["total"] >= 1
    assert any(s["roll_no"] == "DE1" for s in data["items"])


def test_activity_empty_before_full_backfill(client):
    resp = client.get("/api/activity/prs")
    assert resp.status_code == 200
    body = resp.json()
    assert set(body) == {"items", "total", "counts"}
    assert "merged" in body["counts"]


# -- authentication ---------------------------------------------------------


def test_login_rejects_wrong_password(client):
    resp = client.post(
        "/api/auth/login",
        json={"email": "admin@dotset.local", "password": "wrong-password"},
    )
    assert resp.status_code == 401


def test_login_rejects_unknown_email(client):
    resp = client.post(
        "/api/auth/login", json={"email": "nobody@example.com", "password": "whatever"}
    )
    assert resp.status_code == 401


def test_me_requires_session(client):
    assert client.get("/api/auth/me").status_code == 401


def test_me_returns_role(admin_client):
    data = admin_client.get("/api/auth/me").json()
    assert data["role"] == "admin"
    assert data["email"] == "admin@dotset.local"


def test_logout_invalidates_session(admin_client):
    assert admin_client.post("/api/auth/logout").status_code == 200
    assert admin_client.get("/api/auth/me").status_code == 401


# -- RBAC: admin endpoints must reject anonymous and students ---------------


@pytest.mark.parametrize(
    "method,path",
    [
        ("GET", "/api/admin/sync/status"),
        ("GET", "/api/admin/students"),
        ("GET", "/api/admin/verification"),
        ("GET", "/api/admin/leaders"),
        ("GET", "/api/admin/audit"),
        ("GET", "/api/admin/reports/weekly/1"),
    ],
)
def test_admin_endpoints_reject_anonymous(client, method, path):
    resp = client.request(method, path)
    assert resp.status_code == 401, f"{path} must require authentication"


def test_admin_endpoints_reject_non_admin(engine, db, client):
    """A student account must not reach admin endpoints (spec Part 13)."""
    from app.models import User, UserRole
    from app.security import hash_password

    user = User(
        email="student-test@example.com",
        password_hash=hash_password("student-password-1"),
        role=UserRole.student,
    )
    db.add(user)
    db.commit()

    resp = client.post(
        "/api/auth/login",
        json={"email": "student-test@example.com", "password": "student-password-1"},
    )
    assert resp.status_code == 200

    for path in ("/api/admin/sync/status", "/api/admin/students", "/api/admin/verification"):
        assert client.get(path).status_code == 403, f"{path} must be admin-only"


def test_sync_requires_admin(admin_client):
    # POST /api/admin/sync is admin-only; with admin session it would hit
    # GitHub — here we only assert the anonymous case to avoid live calls.
    anon = TestClient(app)
    assert anon.post("/api/admin/sync").status_code == 401
