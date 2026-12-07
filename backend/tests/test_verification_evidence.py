"""Feature 5 — verification queue evidence drawer & explicit rejection.

Contract verified against the real FastAPI app + PostgreSQL test DB:

  * ``GET /api/admin/verification`` carries INLINE PR evidence — body,
    html_url, merged/merged_at/merged_by, the full commit list and the
    changed files — all read from rows sync already persists, i.e. listing
    the queue costs ZERO extra GitHub API calls (60 req/hr budget).
  * ``merged_by`` is only available from GitHub's PR *detail* endpoint (the
    list payload omits the key entirely — verified live), so sync pays one
    detail call per newly discovered / newly merged PR and NEVER re-fetches
    a PR that was already merged before Feature 5.
  * ``POST /api/admin/verification/{id}/resolve`` gains ``action=reject``:
      - a blank / whitespace-only reason -> 400, nothing changes
      - the reason field entirely absent  -> 422 (schema contract)
      - a real reason -> status becomes ``rejected``, ZERO task completions
        are granted (even when a task_id is supplied) and one
        ``audit_logs`` row records the reason, the PR + student context and
        the admin actor.
  * ``resolution_note`` is accepted as an alias of ``reason``.
"""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.github_client import CommitRecord
from app.main import app
from app.models import (
    ExpTransaction,
    PullRequest,
    PullRequestCommit,
    QueueKind,
    QueueStatus,
    Student,
    TaskCompletion,
    VerificationQueue,
)
from app.sync_service import SyncService
from tests.conftest import FakeGitHubClient, make_pr

T0 = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)
REPO = "StartwithDot/DATA_ENGINEERING_SPRINT-1"


# -- helpers ----------------------------------------------------------------


def _run(db, prs, commits=None, files=None, client=None):
    client = client or FakeGitHubClient(prs=prs, commits=commits or {}, files=files or {})
    return SyncService(db, client=client).run(), client


def _own(path: str, additions: int = 10, deletions: int = 3) -> dict:
    return {"path": path, "additions": additions, "deletions": deletions}


def _exp(db, roll_no: str) -> int:
    student = db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()
    return int(
        db.execute(
            select(func.coalesce(func.sum(ExpTransaction.amount), 0)).where(
                ExpTransaction.student_id == student.id
            )
        ).scalar_one()
    )


def _completions(db, roll_no: str) -> int:
    student = db.execute(select(Student).where(Student.roll_no == roll_no)).scalar_one()
    return int(
        db.execute(
            select(func.count(TaskCompletion.id)).where(TaskCompletion.student_id == student.id)
        ).scalar_one()
    )


def _queue(db, kind: QueueKind) -> VerificationQueue:
    return db.execute(
        select(VerificationQueue).where(VerificationQueue.kind == kind)
    ).scalars().one()


def _reread(db) -> None:
    """End the test session's read transaction so it observes the API's commits.

    The FastAPI app writes through its own session; PostgreSQL READ COMMITTED
    only shows those rows to a *fresh* statement, and SQLAlchemy's identity
    map must be dropped first.
    """
    db.commit()
    db.expire_all()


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


def _pending_item_id(admin_client) -> int:
    items = admin_client.get("/api/admin/verification?status=pending").json()
    assert len(items) >= 1, "the sync must have queued something to resolve"
    return items[0]["id"]


def _reject(admin_client, item_id: int, body: dict):
    return admin_client.post(f"/api/admin/verification/{item_id}/resolve", json=body)


# -- evidence: inline PR evidence in the queue ------------------------------


class RichCommitClient(FakeGitHubClient):
    """Commits carrying author + timestamp (real GitHub payloads always do)."""

    def iter_pr_commits(self, number: int):
        self.api_calls += 1
        for i, msg in enumerate(self.commits.get(number, [])):
            yield CommitRecord(
                sha=f"sha-{number}-{i}",
                message=msg,
                author_login="Nidhin506",
                committed_at=T0,
            )


def test_verification_endpoint_exposes_inline_pr_evidence(admin_client, seeded_db):
    """The drawer is fed entirely by the list response — no client-side fetch."""
    db = seeded_db
    prs = [make_pr(800, author="Nidhin506", title="G0.1 first commit",
                   body="Implements G0.1 in my own folder.", merged_at=T0)]
    files = {800: [_own("students/DE2/answers.md", 9, 2)]}  # other folder -> flagged
    _run(
        db,
        prs,
        commits={800: ["G0.1 first commit"]},
        client=RichCommitClient(prs=prs, commits={800: ["G0.1 first commit"]}, files=files),
    )

    items = admin_client.get("/api/admin/verification?status=pending").json()
    sanity = [i for i in items if i["kind"] == "pr_sanity"]
    assert len(sanity) == 1
    ev = sanity[0]

    # -- identity ----------------------------------------------------------
    assert ev["pr_number"] == 800
    assert ev["author_login"] == "Nidhin506"

    # -- inline evidence (Feature 5) --------------------------------------
    assert ev["pr_body"] == "Implements G0.1 in my own folder."
    assert ev["pr_html_url"] == "https://example.test/pull/800"
    assert ev["merged"] is True
    assert ev["merged_at"] is not None

    # -- full commit list --------------------------------------------------
    assert len(ev["commits"]) == 1
    commit = ev["commits"][0]
    assert commit["sha"] == "sha-800-0"
    assert commit["message"] == "G0.1 first commit"
    assert commit["author_login"] == "Nidhin506"
    assert commit["authored_at"] is not None, "committed_at maps to authored_at"

    # -- Feature 1 evidence still present ----------------------------------
    assert ev["flags"] == ["outside_student_folder"]
    assert ev["changed_files"] == [
        {"path": "students/DE2/answers.md", "additions": 9, "deletions": 2, "changes": 11}
    ]


def test_verification_endpoint_evidence_costs_no_extra_github_calls(
    admin_client, seeded_db, monkeypatch
):
    """Listing the queue never touches GitHub — evidence comes from the DB.

    Any HTTP call the endpoint made would go through ``GitHubClient._get``,
    which is booby-trapped here.
    """
    db = seeded_db
    _run(
        db,
        [make_pr(801, author="totally-unknown-user", title="G0.1 first commit")],
        commits={801: ["G0.1 first commit"]},
    )

    from app.github_client import GitHubClient

    def _boom(self, path, params=None):
        raise AssertionError(f"the queue must not call GitHub (tried {path})")

    monkeypatch.setattr(GitHubClient, "_get", _boom)

    for _ in range(3):
        resp = admin_client.get("/api/admin/verification?status=pending")
        assert resp.status_code == 200
        assert resp.json(), "the unknown-contributor item must be listed"


# -- merged_by: detail endpoint only ----------------------------------------


class DetailEndpointClient(FakeGitHubClient):
    """The LIST payload has no merged_by (real GitHub behaviour, verified);
    the DETAIL payload does. Counts detail calls so the budget contract —
    one call per newly merged PR, never for historical rows — is testable.
    """

    detail_merged_by = "release-manager"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.detail_calls = 0

    def get_pull_request(self, number: int):
        self.detail_calls += 1
        rec = super().get_pull_request(number)
        return replace(rec, merged_by=self.detail_merged_by)


def test_merged_by_is_filled_from_the_detail_endpoint(seeded_db):
    db = seeded_db
    prs = [make_pr(802, author="Nidhin506", title="G0.1 first commit")]  # merged_by=None
    client_ = DetailEndpointClient(prs=prs, commits={802: ["G0.1 first commit"]})

    _run(db, prs, commits={802: ["G0.1 first commit"]}, client=client_)

    row = db.execute(
        select(PullRequest).where(PullRequest.pr_number == 802, PullRequest.repo_full_name == REPO)
    ).scalar_one()
    assert row.merged_by == "release-manager", "detail endpoint must fill merged_by"
    assert client_.detail_calls == 1, "exactly one detail call for a new merged PR"


def test_already_merged_historical_pr_never_calls_the_detail_endpoint(seeded_db):
    """Feature 1's rate-limit budget extends to merged_by: no re-fetch."""
    db = seeded_db
    student = db.execute(select(Student).where(Student.roll_no == "DE1")).scalar_one()
    db.add(
        PullRequest(
            repo_full_name=REPO,
            pr_number=713,
            title="G0.1 first commit",
            state="closed",
            merged=True,
            merged_at=T0,
            author_login="Nidhin506",
            student_id=student.id,
        )
    )
    db.commit()

    prs = [make_pr(713, author="Nidhin506", title="G0.1 first commit (edited)")]
    client_ = DetailEndpointClient(prs=prs, commits={713: ["G0.1 first commit"]})
    _run(db, prs, commits={713: ["G0.1 first commit"]}, client=client_)

    assert client_.detail_calls == 0, "an already-merged PR must never be re-fetched"
    row = db.execute(select(PullRequest).where(PullRequest.pr_number == 713)).scalar_one()
    assert row.merged_by is None, "historical rows honestly report 'not recorded'"


def test_list_payload_merged_by_is_used_without_a_detail_call(seeded_db):
    """If a list payload ever carries merged_by, no detail call is paid."""
    db = seeded_db
    prs = [make_pr(803, author="Nidhin506", title="G0.1 first commit",
                   merged_by="lead-reviewer")]

    class NoDetailClient(FakeGitHubClient):
        def get_pull_request(self, number: int):
            raise AssertionError("list payload already had merged_by — no detail call needed")

    client_ = NoDetailClient(prs=prs, commits={803: ["G0.1 first commit"]})
    _run(db, prs, commits={803: ["G0.1 first commit"]}, client=client_)

    row = db.execute(select(PullRequest).where(PullRequest.pr_number == 803)).scalar_one()
    assert row.merged_by == "lead-reviewer"


# -- reject: blank reason must fail -----------------------------------------


def _seed_no_task_queue(admin_client, db) -> int:
    """A mapped student's merged PR that declares nothing -> queued item."""
    _run(
        db,
        [make_pr(804, author="Nidhin506", title="Week2 work", merged_at=T0)],
        commits={804: ["task_1", "added comments"]},
    )
    return _pending_item_id(admin_client)


def test_reject_with_blank_reason_is_refused(admin_client, seeded_db):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)
    exp_before, completions_before = _exp(db, "DE1"), _completions(db, "DE1")

    for blank in ("", "   ", "\t\n "):
        resp = _reject(admin_client, item_id, {"action": "reject", "reason": blank})
        assert resp.status_code == 400, f"blank reason {blank!r} must be refused"
        assert "reason" in resp.json()["detail"].lower()

    # Nothing changed: still pending, no credit moved, no audit row.
    _reread(db)
    assert _queue(db, QueueKind.no_task_declared).status == QueueStatus.pending
    assert _exp(db, "DE1") == exp_before
    assert _completions(db, "DE1") == completions_before
    entries = admin_client.get("/api/admin/audit?limit=200").json()["entries"]
    assert [e for e in entries if e["action"] == "verification.reject"] == []


def test_reject_without_any_reason_field_is_a_schema_error(admin_client, seeded_db):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)

    resp = _reject(admin_client, item_id, {"action": "reject"})
    assert resp.status_code == 422, "a missing reason field is a 422, not a 400"

    _reread(db)
    assert _queue(db, QueueKind.no_task_declared).status == QueueStatus.pending


def test_reject_requires_admin(admin_client, client, seeded_db):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)

    anon = TestClient(app)
    resp = anon.post(
        f"/api/admin/verification/{item_id}/resolve",
        json={"action": "reject", "reason": "anything"},
    )
    assert resp.status_code == 401, "only an admin may reject a claim"

    _reread(db)
    assert _queue(db, QueueKind.no_task_declared).status == QueueStatus.pending


# -- reject: the happy path -------------------------------------------------


def _first_task_id(admin_client) -> int:
    tasks = admin_client.get("/api/admin/tasks").json()["tasks"]
    assert tasks, "the seed must provide curriculum tasks"
    return tasks[0]["id"]


def test_reject_with_reason_updates_status_grants_nothing_and_audits(
    admin_client, seeded_db
):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)
    task_id = _first_task_id(admin_client)
    exp_before = _exp(db, "DE1")

    resp = _reject(
        admin_client,
        item_id,
        # task_id is deliberately supplied: a REJECT must never credit it.
        {"action": "reject", "reason": "Task not actually completed", "task_id": task_id},
    )
    assert resp.status_code == 200, resp.text

    # 1) status flipped, decision recorded on the queue row
    _reread(db)
    item = db.get(VerificationQueue, item_id)
    assert item.status == QueueStatus.rejected
    assert item.resolution == "Task not actually completed"
    assert item.resolved_by is not None, "the deciding admin is recorded"
    assert item.resolved_at is not None

    # 2) ZERO tasks granted, EXP untouched
    assert _completions(db, "DE1") == 0, "a rejection must grant no task"
    assert _exp(db, "DE1") == exp_before, "a rejection must not move EXP"

    # 3) the queue filters reflect it
    rejected = admin_client.get("/api/admin/verification?status=rejected").json()
    assert [i["id"] for i in rejected] == [item_id]
    pending = admin_client.get("/api/admin/verification?status=pending").json()
    assert item_id not in [i["id"] for i in pending]

    # 4) audit row: reason + PR/student context + admin actor
    entries = admin_client.get("/api/admin/audit?limit=200").json()["entries"]
    hits = [e for e in entries if e["action"] == "verification.reject"]
    assert len(hits) == 1, "exactly one rejection audit row"
    hit = hits[0]
    assert hit["actor"] == "admin@dotset.local"
    assert hit["entity"] == "verification_queue"
    assert hit["entity_id"] == str(item_id)

    after = json.loads(hit["after"])
    assert after["reason"] == "Task not actually completed"
    assert after["action"] == "reject"
    assert after["pr_number"] == 804
    assert after["author_login"] == "Nidhin506"
    assert after["student_roll_no"] == "DE1"
    assert after["tasks_granted"] == 0
    assert after["status"] == "rejected"
    before = json.loads(hit["before"])
    assert before["status"] == "pending", "before/after bracket the verdict"


def test_reject_accepts_resolution_note_as_the_reason_alias(admin_client, seeded_db):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)

    resp = _reject(
        admin_client, item_id, {"action": "reject", "resolution_note": "Duplicate/spam PR"}
    )
    assert resp.status_code == 200, resp.text

    _reread(db)
    item = db.get(VerificationQueue, item_id)
    assert item.status == QueueStatus.rejected
    assert item.resolution == "Duplicate/spam PR"


def test_reject_of_blank_resolution_note_is_refused(admin_client, seeded_db):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)

    resp = _reject(admin_client, item_id, {"action": "reject", "resolution_note": "  "})
    assert resp.status_code == 400

    _reread(db)
    assert db.get(VerificationQueue, item_id).status == QueueStatus.pending


# -- reject vs the existing actions -----------------------------------------


def test_add_task_still_credits_after_reject_flow_is_available(admin_client, seeded_db):
    """Feature 5 must not disturb the historical add_task resolution."""
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)
    task_id = _first_task_id(admin_client)

    resp = admin_client.post(
        f"/api/admin/verification/{item_id}/resolve",
        json={"action": "add_task", "task_id": task_id, "reason": "Confirmed in Discord"},
    )
    assert resp.status_code == 200, resp.text

    _reread(db)
    assert db.get(VerificationQueue, item_id).status == QueueStatus.resolved
    assert _completions(db, "DE1") == 1, "add_task keeps granting exactly one task"


def test_dismiss_still_parks_without_a_verdict(admin_client, seeded_db):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)

    resp = admin_client.post(
        f"/api/admin/verification/{item_id}/resolve",
        json={"action": "dismiss", "reason": "Parked for later"},
    )
    assert resp.status_code == 200, resp.text

    _reread(db)
    item = db.get(VerificationQueue, item_id)
    assert item.status == QueueStatus.dismissed
    assert _completions(db, "DE1") == 0


def test_dismiss_without_reason_keeps_the_old_422_contract(admin_client, seeded_db):
    db = seeded_db
    item_id = _seed_no_task_queue(admin_client, db)

    resp = admin_client.post(
        f"/api/admin/verification/{item_id}/resolve", json={"action": "dismiss"}
    )
    assert resp.status_code == 422, "dismiss/add_task still require the reason field"
