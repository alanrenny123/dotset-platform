"""Feature 1 — folder-ownership & PR sanity checks (anti-EXP farming).

The invigilator needs to *see* suspicious PRs; the platform must never
punish automatically. Contract verified here with mocked GitHub file
payloads:

  * a PR inside the author's own students/{roll_no}/ folder with a real diff
    is not flagged
  * touching another student's students/DE*/ folder (or nothing of one's own)
    -> outside_student_folder
  * additions + deletions <= 2 -> trivial_diff
  * declaring only tasks already credited, or merging again within 10 minutes
    with overlapping / no new tasks -> duplicate_task_or_burst
  * flags are advisory: EXP, task credit and historical rows never change
  * idempotent: files are fetched once per PR, ever (historical PRs never)
  * a rate limit during the fetch rolls the PR back to its savepoint and the
    next run resumes it intact
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.github_client import RateLimitError
from app.main import app
from app.models import (
    ExpTransaction,
    PullRequest,
    QueueKind,
    QueueStatus,
    Student,
    TaskCompletion,
    VerificationQueue,
)
from app.sync_service import SyncService, compute_sanity_flags
from tests.conftest import FakeGitHubClient, make_pr

T0 = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)
T5 = datetime(2026, 11, 1, 12, 5, tzinfo=timezone.utc)


# -- helpers ----------------------------------------------------------------


def _run(db, prs, commits=None, files=None, client=None):
    client = client or FakeGitHubClient(prs=prs, commits=commits or {}, files=files or {})
    return SyncService(db, client=client).run(), client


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


def _flags(db, pr_number: int) -> list | None:
    row = db.execute(
        select(PullRequest).where(
            PullRequest.pr_number == pr_number,
            PullRequest.repo_full_name == "StartwithDot/DATA_ENGINEERING_SPRINT-1",
        )
    ).scalar_one()
    return list(row.flags) if row.flags is not None else None


def _sanity_rows(db) -> list[VerificationQueue]:
    return list(
        db.execute(
            select(VerificationQueue).where(VerificationQueue.kind == QueueKind.pr_sanity)
        ).scalars()
    )


def _own(path: str, additions: int = 10, deletions: int = 3) -> dict:
    """A substantial change inside the author's own folder (never trivial)."""
    return {"path": path, "additions": additions, "deletions": deletions}


# -- clean PR ---------------------------------------------------------------


def test_own_folder_pr_with_real_diff_is_not_flagged(seeded_db):
    db = seeded_db
    files = {700: [_own("students/DE1/G0.1.md"), _own("README.md", 5, 1)]}
    _run(
        db,
        [make_pr(700, author="Nidhin506", title="G0.1 first commit", merged_at=T0)],
        commits={700: ["G0.1 first commit"]},
        files=files,
    )

    assert _flags(db, 700) == [], "a normal own-folder PR must be clean"
    assert _sanity_rows(db) == [], "a clean PR must not be queued"
    assert _exp(db, "DE1") == 4
    assert _completions(db, "DE1") == 1


# -- folder ownership -------------------------------------------------------


def test_pr_touching_another_students_folder_is_flagged(seeded_db):
    db = seeded_db
    files = {
        701: [
            _own("students/DE1/work.md"),
            _own("students/DE2/answers.md", 6, 1),
        ]
    }
    _run(
        db,
        [make_pr(701, author="Nidhin506", title="G0.1 first commit", merged_at=T0)],
        commits={701: ["G0.1 first commit"]},
        files=files,
    )

    assert _flags(db, 701) == ["outside_student_folder"]
    rows = _sanity_rows(db)
    assert len(rows) == 1
    assert rows[0].status == QueueStatus.pending
    assert rows[0].payload == "outside_student_folder"
    assert "students/DE2" in (rows[0].detail or "") or "student folder" in (rows[0].detail or "")

    # Advisory only: the PR still earns its EXP and its task credit.
    assert _exp(db, "DE1") == 4
    assert _completions(db, "DE1") == 1


def test_pr_with_zero_files_in_own_folder_is_flagged(seeded_db):
    db = seeded_db
    files = {702: [{"path": "notes/scratch.md", "additions": 40, "deletions": 10}]}
    _run(
        db,
        [make_pr(702, author="Nidhin506", title="G0.1 first commit", merged_at=T0)],
        commits={702: ["G0.1 first commit"]},
        files=files,
    )

    assert _flags(db, 702) == ["outside_student_folder"]
    assert len(_sanity_rows(db)) == 1


def test_de1_and_de10_folders_are_distinguished(seeded_db):
    """students/DE1 must never claim students/DE10/ files (or vice versa)."""
    db = seeded_db
    files = {
        703: [{"path": "students/DE10/answers.md", "additions": 12, "deletions": 3}],
        704: [{"path": "students/DE10/work.md", "additions": 12, "deletions": 3}],
    }
    _run(
        db,
        [
            make_pr(703, author="Nidhin506", title="G0.1 first commit", merged_at=T0),
            make_pr(704, author="lohith-v-06", title="G0.2 snowflake login", merged_at=T0),
        ],
        commits={703: ["G0.1 first commit"], 704: ["G0.2 snowflake login"]},
        files=files,
    )

    assert _flags(db, 703) == ["outside_student_folder"], "DE1 touching DE10's folder is cross-folder"
    assert _flags(db, 704) == [], "DE10 working in its own folder is clean"


# -- trivial diff -----------------------------------------------------------


def test_trivial_diff_is_flagged(seeded_db):
    db = seeded_db
    files = {705: [{"path": "students/DE1/G0.1.md", "additions": 1, "deletions": 1}]}
    _run(
        db,
        [make_pr(705, author="Nidhin506", title="G0.1 first commit", merged_at=T0)],
        commits={705: ["G0.1 first commit"]},
        files=files,
    )

    assert _flags(db, 705) == ["trivial_diff"]
    rows = _sanity_rows(db)
    assert len(rows) == 1 and rows[0].payload == "trivial_diff"
    # Still advisory: EXP is unchanged by the flag.
    assert _exp(db, "DE1") == 4


# -- duplicate / burst ------------------------------------------------------


def test_duplicate_task_pr_is_flagged(seeded_db):
    db = seeded_db
    files = {
        706: [_own("students/DE1/G0.1.md")],
        707: [_own("students/DE1/G0.1-fix.md")],
    }
    _run(
        db,
        [
            make_pr(706, author="Nidhin506", title="G0.1 first commit", merged_at=T0),
            make_pr(707, author="Nidhin506", title="G0.1 again fixed", merged_at=T0),
        ],
        commits={706: ["G0.1 first commit"], 707: ["G0.1 again fixed"]},
        files=files,
    )

    assert _flags(db, 706) == [], "the first PR to declare the task is clean"
    assert _flags(db, 707) == ["duplicate_task_or_burst"]
    assert len(_sanity_rows(db)) == 1

    # The rule that must survive: credit is never duplicated, EXP still pays.
    assert _completions(db, "DE1") == 1
    assert _exp(db, "DE1") == 8


def test_burst_within_ten_minutes_with_no_new_tasks_is_flagged(seeded_db):
    db = seeded_db
    files = {
        708: [_own("students/DE1/G0.1.md")],
        709: [_own("students/DE1/cleanup.md", 8, 1)],
    }
    _run(
        db,
        [
            make_pr(708, author="Nidhin506", title="G0.1 first commit", merged_at=T0),
            # 5 minutes later: declares no new task at all.
            make_pr(709, author="Nidhin506", title="weekly cleanup", merged_at=T5),
        ],
        commits={708: ["G0.1 first commit"], 709: ["tidy up"]},
        files=files,
    )

    assert _flags(db, 708) == []
    assert _flags(db, 709) == ["duplicate_task_or_burst"]


def test_distinct_tasks_within_ten_minutes_are_not_flagged(seeded_db):
    """The burst rule must not punish normal rapid, productive work."""
    db = seeded_db
    files = {
        710: [_own("students/DE1/G0.1.md")],
        711: [_own("students/DE1/G0.2.md")],
    }
    _run(
        db,
        [
            make_pr(710, author="Nidhin506", title="G0.1 first commit", merged_at=T0),
            make_pr(711, author="Nidhin506", title="G0.2 snowflake login", merged_at=T5),
        ],
        commits={710: ["G0.1 first commit"], 711: ["G0.2 snowflake login"]},
        files=files,
    )

    assert _flags(db, 710) == []
    assert _flags(db, 711) == [], "new tasks minutes apart are legitimate"
    assert _sanity_rows(db) == []
    assert _completions(db, "DE1") == 2
    assert _exp(db, "DE1") == 8


# -- idempotency ------------------------------------------------------------


def test_sanity_is_idempotent_across_resync(seeded_db):
    db = seeded_db
    prs = [make_pr(712, author="Nidhin506", title="G0.1 first commit", merged_at=T0)]
    commits = {712: ["G0.1 first commit"]}
    files = {712: [_own("students/DE2/answers.md", 9, 2)]}
    client = FakeGitHubClient(prs=prs, commits=commits, files=files)

    SyncService(db, client=client).run()
    assert client.files_calls == 1
    assert _flags(db, 712) == ["outside_student_folder"]
    exp_after_first = _exp(db, "DE1")
    assert exp_after_first == 4

    # 1. identical re-sync: the PR is not even in the delta.
    SyncService(db, client=client).run()
    assert client.files_calls == 1, "a re-sync must not refetch files"
    assert len(_sanity_rows(db)) == 1

    # 2. a title edit re-processes the PR (delta) — still no refetch: the row
    #    was already merged, i.e. it is history now.
    prs[0] = make_pr(712, author="Nidhin506", title="G0.1 first commit (edited)", merged_at=T0)
    SyncService(db, client=client).run()
    assert client.files_calls == 1, "an already-merged PR must never refetch files"
    assert _flags(db, 712) == ["outside_student_folder"]
    assert len(_sanity_rows(db)) == 1, "one queue row per flagged PR, ever"
    assert _exp(db, "DE1") == exp_after_first == 4, "flags never touch EXP"


def test_historical_merged_pr_is_never_inspected(seeded_db):
    """A PR row that predates the feature stays flags=NULL, files unfetched."""
    db = seeded_db
    student = db.execute(select(Student).where(Student.roll_no == "DE1")).scalar_one()
    pr = PullRequest(
        repo_full_name="StartwithDot/DATA_ENGINEERING_SPRINT-1",
        pr_number=713,
        title="G0.1 first commit",
        state="closed",
        merged=True,
        merged_at=T0,
        author_login="Nidhin506",
        student_id=student.id,
    )
    db.add(pr)
    db.commit()

    client = FakeGitHubClient(
        prs=[make_pr(713, author="Nidhin506", title="G0.1 first commit (edited)", merged_at=T0)],
        commits={713: ["G0.1 first commit"]},
        files={713: [_own("students/DE1/G0.1.md")]},
    )
    SyncService(db, client=client).run()

    assert client.files_calls == 0, "historical PRs must never hit the files endpoint"
    assert _flags(db, 713) is None
    assert _sanity_rows(db) == []


# -- rate limit -------------------------------------------------------------


class FilesRateLimitedClient(FakeGitHubClient):
    """Raises on every changed-files call (simulated exhausted budget)."""

    def get_pr_files(self, number: int):
        self.files_calls += 1
        raise RateLimitError("rate limit on files endpoint", reset_at=None)


def test_rate_limit_during_file_fetch_rolls_back_then_resumes(seeded_db):
    db = seeded_db
    prs = [make_pr(714, author="Nidhin506", title="G0.1 first commit", merged_at=T0)]
    commits = {714: ["G0.1 first commit"]}
    files = {714: [_own("students/DE1/G0.1.md")]}

    result, _ = _run(db, prs, commits, client=FilesRateLimitedClient(prs=prs, commits=commits))
    assert result.status == "partial"
    assert any("Rate limited" in e for e in result.errors)

    # The PR rolled back whole to its savepoint: no row, no EXP, no credit.
    assert db.execute(select(func.count(PullRequest.id))).scalar_one() == 0
    assert _exp(db, "DE1") == 0
    assert _completions(db, "DE1") == 0

    # Next run completes it, sanity included.
    result2, client2 = _run(db, prs, commits, files=files)
    assert result2.status == "success"
    assert client2.files_calls == 1
    assert _flags(db, 714) == []
    assert _exp(db, "DE1") == 4
    assert _completions(db, "DE1") == 1


# -- admin API --------------------------------------------------------------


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


def test_verification_endpoint_exposes_flags_and_changed_files(admin_client, seeded_db):
    db = seeded_db
    files = {715: [_own("students/DE2/answers.md", 9, 2)]}
    _run(
        db,
        [make_pr(715, author="Nidhin506", title="G0.1 first commit", merged_at=T0)],
        commits={715: ["G0.1 first commit"]},
        files=files,
    )

    items = admin_client.get("/api/admin/verification?status=pending").json()
    sanity = [i for i in items if i["kind"] == "pr_sanity"]
    assert len(sanity) == 1
    assert sanity[0]["flags"] == ["outside_student_folder"]
    assert sanity[0]["changed_files"] == [
        {"path": "students/DE2/answers.md", "additions": 9, "deletions": 2, "changes": 11}
    ]
    assert sanity[0]["pr_number"] == 715
    assert sanity[0]["author_login"] == "Nidhin506"


def test_verification_endpoint_reports_empty_flags_for_other_kinds(admin_client, seeded_db):
    db = seeded_db
    _run(db, [make_pr(716, author="totally-unknown-user", title="G0.1 first commit", merged_at=T0)])

    items = admin_client.get("/api/admin/verification?status=pending").json()
    unknown = [i for i in items if i["kind"] == "unknown_contributor"]
    assert len(unknown) == 1
    assert unknown[0]["flags"] == []
    assert unknown[0]["changed_files"] == []


# -- pure rule function (fast edge-case coverage) ---------------------------


def test_pure_flags_distinguish_de1_from_de10():
    common = dict(additions=10, deletions=5, declared={"G0.1"}, held=set(), nearby_declared=[])
    assert compute_sanity_flags(
        own_folder="students/DE1", file_paths=["students/DE10/x.md"], **common
    ) == ["outside_student_folder"]
    assert compute_sanity_flags(
        own_folder="students/DE10", file_paths=["students/DE10/x.md"], **common
    ) == []
    # Case differences in the path are still the student's own folder.
    assert compute_sanity_flags(
        own_folder="students/DE1", file_paths=["students/de1/x.md"], **common
    ) == []


def test_pure_flags_duplicate_and_burst_rules():
    base = dict(own_folder="students/DE1", file_paths=["students/DE1/x.md"], additions=9, deletions=4)

    # Clean: nothing held, nobody nearby.
    assert compute_sanity_flags(
        declared={"G0.1"}, held=set(), nearby_declared=[], **base
    ) == []

    # Duplicate: every declared task is already credited elsewhere.
    assert compute_sanity_flags(
        declared={"G0.1"}, held={"G0.1", "G0.2"}, nearby_declared=[], **base
    ) == ["duplicate_task_or_burst"]

    # Partial overlap with an earlier PR counts as duplicate declared work too
    # only when ALL declared tasks are held.
    assert compute_sanity_flags(
        declared={"G0.1", "G0.3"}, held={"G0.1"}, nearby_declared=[], **base
    ) == []

    # Burst: overlapping declaration inside the 10-minute window.
    assert compute_sanity_flags(
        declared={"G0.1"}, held=set(), nearby_declared=[{"G0.1"}], **base
    ) == ["duplicate_task_or_burst"]

    # Burst: no declaration at all next to another merged PR = "no new tasks".
    assert compute_sanity_flags(
        declared=set(), held=set(), nearby_declared=[{"G0.1"}], **base
    ) == ["duplicate_task_or_burst"]

    # Empty declaration with nobody nearby stays clean (no_task_declared
    # already covers that case).
    assert compute_sanity_flags(
        declared=set(), held=set(), nearby_declared=[], **base
    ) == []
