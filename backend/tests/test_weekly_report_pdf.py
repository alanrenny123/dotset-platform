"""Filtered weekly report PDF export (Admin → Reports).

Contract verified against the real FastAPI app + PostgreSQL test DB:

  * the weekly report data exposes ``discord_username``, the exact
    ``pending_task_ids`` for the week and the Weeks 1..N cumulative counts
  * ``GET /api/admin/reports/weekly/{n}/pdf?filter=...&scope=...`` returns a
    valid ``%PDF`` document for every filter/scope combination
  * ``scope=this_week`` evaluates only Week N; ``scope=cumulative`` evaluates
    every task in Weeks 1..N (``none_completed`` defaults to cumulative)
  * each filter selects exactly the expected students using the scoped counts
  * the PDF embeds the student rows and their Discord handles
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import (
    Cohort,
    CohortStatus,
    Student,
    Task,
    TaskCompletion,
    Week,
)

DISPLAY_NAMES = {
    "DE1": "Nidhin",
    "DE2": "Nived",
    "DE3": "Alan",
    "DE4": "Vaisakh",
    "DE5": "Bilin",
}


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


def _week_tasks(db, week_number: int = 1) -> list[Task]:
    cohort = db.execute(
        select(Cohort).where(Cohort.status == CohortStatus.active)
    ).scalar_one()
    return list(
        db.execute(
            select(Task)
            .join(Week, Week.id == Task.week_id)
            .where(Week.cohort_id == cohort.id, Week.week_number == week_number)
            .order_by(Task.sort_order, Task.id)
        ).scalars()
    )


def _credit(db, roll_no: str, tasks: list[Task]) -> None:
    student = db.execute(
        select(Student).where(Student.roll_no == roll_no)
    ).scalar_one()
    for task in tasks:
        db.add(
            TaskCompletion(
                student_id=student.id,
                task_id=task.id,
                source="manual",
            )
        )
    db.commit()


def _prepare(db) -> list[Task]:
    """DE1 completes the whole week, DE2 completes one task, DE3 none."""
    tasks = _week_tasks(db)
    _credit(db, "DE1", tasks)
    _credit(db, "DE2", tasks[:1])
    return tasks


def _pdf(admin_client, report_filter: str, scope: str | None = None, week: int = 1):
    params = f"filter={report_filter}"
    if scope is not None:
        params += f"&scope={scope}"
    resp = admin_client.get(f"/api/admin/reports/weekly/{week}/pdf?{params}")
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.content.startswith(b"%PDF"), "response is a real PDF document"
    effective_scope = scope or {
        "none_completed": "cumulative",
    }.get(report_filter, "this_week")
    assert (
        f"dotset-week-{week}-{report_filter}-{effective_scope}.pdf"
        in resp.headers["content-disposition"]
    )
    return resp


# -- report data: discord handle + exact pending IDs ------------------------


def test_weekly_report_exposes_discord_and_pending_task_ids(admin_client, db):
    tasks = _prepare(db)
    report = admin_client.get("/api/admin/reports/weekly/1").json()
    rows = {r["roll_no"]: r for r in report["rows"]}

    assert report["week_title"], "title block needs the curriculum week title"

    assert rows["DE1"]["discord_username"] == "neptune506."
    assert rows["DE1"]["week_total_tasks"] == len(tasks)
    assert rows["DE1"]["week_completed_tasks"] == len(tasks)
    assert rows["DE1"]["week_pending_tasks"] == 0
    assert rows["DE1"]["pending_task_ids"] == []

    assert rows["DE2"]["week_completed_tasks"] == 1
    assert rows["DE2"]["week_pending_tasks"] == len(tasks) - 1
    assert tasks[0].task_id not in rows["DE2"]["pending_task_ids"]
    assert set(rows["DE2"]["pending_task_ids"]) == {
        task.task_id for task in tasks[1:]
    }

    # DE3 did nothing: every task is still pending, in curriculum order.
    assert rows["DE3"]["week_completed_tasks"] == 0
    assert rows["DE3"]["pending_task_ids"] == [task.task_id for task in tasks]

    # Tracker handles exist for mapped + unmapped-GitHub students alike.
    assert rows["DE4"]["discord_username"] == "zaoto_93"
    # DE9 has no Discord handle in the tracker.
    assert rows["DE9"]["discord_username"] is None


# -- the four filters select exactly the expected students ------------------


@pytest.mark.parametrize(
    ("report_filter", "included", "excluded"),
    [
        ("all", ["DE1", "DE2", "DE3", "DE4"], []),
        ("pending", ["DE2", "DE3", "DE4"], ["DE1"]),
        ("completed_all", ["DE1"], ["DE2", "DE3", "DE4"]),
        ("completed_any", ["DE1", "DE2"], ["DE3", "DE4"]),
    ],
)
def test_pdf_filter_rows(admin_client, db, report_filter, included, excluded):
    _prepare(db)
    body = _pdf(admin_client, report_filter).content

    for roll in included:
        assert DISPLAY_NAMES[roll].encode() in body, (
            f"{roll} should appear in the {report_filter} export"
        )
    for roll in excluded:
        assert DISPLAY_NAMES[roll].encode() not in body, (
            f"{roll} should not appear in the {report_filter} export"
        )


def test_weekly_report_rows_are_in_natural_roll_order(admin_client):
    report = admin_client.get("/api/admin/reports/weekly/1").json()
    rolls = [row["roll_no"] for row in report["rows"]]
    assert rolls == sorted(rolls, key=lambda roll: int(roll[2:]))


def test_pdf_includes_discord_handles_and_headers(admin_client, db):
    _prepare(db)
    body = _pdf(admin_client, "all").content

    # Column headers + the tracker handle render into the document stream.
    # ReportLab escapes parentheses in PDF string literals.
    for text in [
        b"Roll No",
        b"Student Name",
        b"Discord Username",
        b"Pending Tasks \\(Asked\\)",
        b"neptune506.",
        b"zaoto_93",
    ]:
        assert text in body


def test_pdf_rejects_unknown_filter(admin_client):
    resp = admin_client.get("/api/admin/reports/weekly/1/pdf?filter=bogus")
    assert resp.status_code == 400
    assert "filter must be one of" in resp.json()["detail"]


def test_pdf_requires_auth(client):
    assert client.get("/api/admin/reports/weekly/1/pdf").status_code == 401


# -- scope: this week (Week N) vs cumulative (Weeks 1..N) -------------------


def _prepare_two_weeks(db) -> tuple[list[Task], list[Task]]:
    """Build the exact Week-1/Week-2 fixtures the scope tests assert on.

    DE1: all of Week 1 + all of Week 2  → completed both (cumulative all-done)
    DE2: all of Week 1, nothing in Week 2
    DE3: one task in each week
    DE4: nothing at all
    DE5: all of Week 2, nothing in Week 1 → done this week but not cumulatively
    """
    w1 = _week_tasks(db, 1)
    w2 = _week_tasks(db, 2)
    _credit(db, "DE1", w1 + w2)
    _credit(db, "DE2", w1)
    _credit(db, "DE3", w1[:1] + w2[:1])
    _credit(db, "DE5", w2)
    return w1, w2


@pytest.mark.parametrize(
    ("report_filter", "scope", "included", "excluded"),
    [
        # Week 2 only: DE5 finished Week 2, so it is NOT pending this week …
        ("pending", "this_week", ["DE2", "DE3", "DE4"], ["DE1", "DE5"]),
        # … but DE5 never did Week 1, so it IS pending across Weeks 1–2.
        ("pending", "cumulative", ["DE2", "DE3", "DE4", "DE5"], ["DE1"]),
        # Week 2 only: both DE1 and DE5 finished the week.
        ("completed_all", "this_week", ["DE1", "DE5"], ["DE2", "DE3", "DE4"]),
        # Cumulative: only DE1 finished both Week 1 and Week 2.
        ("completed_all", "cumulative", ["DE1"], ["DE2", "DE3", "DE4", "DE5"]),
        # Week 2 only: DE2 and DE4 did nothing this week.
        ("none_completed", "this_week", ["DE2", "DE4"], ["DE1", "DE3", "DE5"]),
        # Cumulative: only DE4 has zero completions across Weeks 1–2.
        ("none_completed", "cumulative", ["DE4"], ["DE1", "DE2", "DE3", "DE5"]),
    ],
)
def test_pdf_filter_scope_rows(
    admin_client, db, report_filter, scope, included, excluded
):
    _prepare_two_weeks(db)
    body = _pdf(admin_client, report_filter, scope=scope, week=2).content

    for roll in included:
        assert DISPLAY_NAMES[roll].encode() in body, (
            f"{roll} should appear in {report_filter}/{scope}"
        )
    for roll in excluded:
        assert DISPLAY_NAMES[roll].encode() not in body, (
            f"{roll} should not appear in {report_filter}/{scope}"
        )


def test_none_completed_defaults_to_cumulative(admin_client, db):
    """No ``scope`` param: ``none_completed`` means Weeks 1..N."""
    _prepare_two_weeks(db)
    body = _pdf(admin_client, "none_completed", week=2).content

    assert DISPLAY_NAMES["DE4"].encode() in body, "DE4 has zero completions"
    # DE2 did all of Week 1, so it must not appear in the cumulative export.
    assert DISPLAY_NAMES["DE2"].encode() not in body


def test_cumulative_pdf_states_scope_and_filter(admin_client, db):
    _prepare_two_weeks(db)
    body = _pdf(
        admin_client, "completed_all", scope="cumulative", week=2
    ).content

    # The title block names both the cumulative range and the filter.
    assert b"Weeks 1" in body
    assert b"Cumulative" in body
    assert b"Students Who Completed All Tasks" in body


def test_weekly_report_exposes_cumulative_counts(admin_client, db):
    w1, w2 = _prepare_two_weeks(db)
    report = admin_client.get("/api/admin/reports/weekly/2").json()
    rows = {r["roll_no"]: r for r in report["rows"]}

    # DE5 finished Week 2 only: single-week done, cumulative still short.
    assert rows["DE5"]["week_total_tasks"] == len(w2)
    assert rows["DE5"]["week_completed_tasks"] == len(w2)
    assert rows["DE5"]["week_pending_tasks"] == 0
    assert rows["DE5"]["cumulative_total_tasks"] == len(w1) + len(w2)
    assert rows["DE5"]["cumulative_completed_tasks"] == len(w2)
    assert rows["DE5"]["cumulative_pending_tasks"] == len(w1)
    assert set(rows["DE5"]["cumulative_pending_task_ids"]) == {
        task.task_id for task in w1
    }

    # DE4 never completed anything in either week.
    assert rows["DE4"]["cumulative_completed_tasks"] == 0
    assert rows["DE4"]["cumulative_pending_task_ids"] == [
        task.task_id for task in w1 + w2
    ]


def test_pdf_rejects_unknown_scope(admin_client):
    resp = admin_client.get(
        "/api/admin/reports/weekly/1/pdf?filter=pending&scope=forever"
    )
    assert resp.status_code == 400
    assert "scope must be one of" in resp.json()["detail"]
