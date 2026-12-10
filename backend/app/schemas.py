"""Pydantic response/request schemas for the DOTSET API."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# -- auth ------------------------------------------------------------------


class LoginRequest(BaseModel):
    email: str
    password: str


class CurrentUser(BaseModel):
    id: int
    email: str
    role: str
    display_name: str | None = None
    student_roll_no: str | None = None


# -- public ----------------------------------------------------------------


class PlatformSummary(BaseModel):
    cohort_name: str
    cohort_slug: str
    students: int
    weeks: int
    tasks: int
    completed_tasks: int
    completion_percent: float
    total_merged_prs: int
    total_exp_awarded: int
    open_verification_items: int
    last_sync_at: datetime | None
    next_sync_at: datetime | None
    current_week: int | None
    current_leader: "LeaderBrief | None" = None


class LeaderBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    roll_no: str
    full_name: str
    role_kind: str
    week_number: int


class CohortOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    slug: str
    name: str
    description: str | None
    status: str
    duration_weeks: int
    repo_owner: str | None = None
    repo_name: str | None = None


class StudentBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    roll_no: str
    full_name: str
    github_username: str | None
    avatar_url: str | None = None
    exp_total: int
    merged_pr_count: int
    completed_task_count: int
    rank: int | None
    streak: int = 0


class StudentListResponse(BaseModel):
    items: list[StudentBrief]
    total: int


class PRHistoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    pr_number: int
    title: str | None
    state: str
    merged: bool
    merged_at: datetime | None
    author_login: str
    html_url: str | None
    exp_awarded: int = 0
    tasks: list[str] = []


class WeekTask(BaseModel):
    """One curriculum task inside a student's weekly ledger."""

    task_id: str
    name: str
    is_milestone: bool = False
    completed: bool = False
    # Feature 2 — when the credit was recorded (task_completions.verified_at)
    # and how it compares to the week deadline (null while not completed).
    completed_at: datetime | None = None
    timeliness: Literal["on_time", "late", "no_deadline"] | None = None


class WeekProgress(BaseModel):
    """Per-week task ledger for one student: done vs still pending."""

    week_number: int
    title: str
    total: int
    completed: int
    pending: int
    percent: float
    # Feature 2 — advisory punctuality (never affects EXP or the streak).
    due_date: datetime | None = None
    on_time: int = 0
    late: int = 0
    tasks: list[WeekTask] = []


class StudentProfile(BaseModel):
    student: StudentBrief
    progress_percent: float
    remaining_tasks: int
    weekly_exp: list[dict]
    recent_prs: list[PRHistoryItem]
    completed_task_ids: list[str]
    week_progress: list[WeekProgress] = []
    streak: int = 0
    mapping_confidence: str | None = None
    mapping_evidence: str | None = None
    # Feature 4 — post-launch format compliance (advisory; None percent while
    # every merged PR is grandfathered, i.e. no cutoff / no post-cutoff PRs).
    compliant_prs: int = 0
    non_compliant_prs: int = 0
    compliance_percent: float | None = None


class LeaderboardRow(BaseModel):
    rank: int
    roll_no: str
    full_name: str
    github_username: str | None
    avatar_url: str | None = None
    exp_total: int
    merged_pr_count: int
    completed_task_count: int
    progress_percent: float
    streak: int = 0


class LeaderboardResponse(BaseModel):
    scope: str
    week: int | None
    tie_break_rule: str
    items: list[LeaderboardRow]
    generated_at: datetime


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    task_id: str
    name: str
    description: str | None
    is_milestone: bool = False
    completed: bool = False


class GroupOut(BaseModel):
    name: str
    is_milestone: bool
    tasks: list[TaskOut]


class WeekOut(BaseModel):
    week_number: int
    title: str
    groups: list[GroupOut]
    completed_count: int = 0
    total_count: int = 0


class CurriculumResponse(BaseModel):
    cohort: str
    total_tasks: int
    weeks: list[WeekOut]


class ActivityResponse(BaseModel):
    items: list[PRHistoryItem]
    total: int
    counts: dict


# -- reports ---------------------------------------------------------------


class StudentReportRow(BaseModel):
    roll_no: str
    full_name: str
    total_tasks: int
    completed_tasks: int
    remaining_tasks: int
    completion_percent: float
    merged_pr_count: int
    exp_earned: int
    # Feature 2 — punctuality of THIS week's completions (0/0 when the week
    # has no deadline: everything classifies as no_deadline).
    on_time_count: int = 0
    late_count: int = 0
    # Feature 3 — inactivity radar (advisory, computed from existing rows).
    days_since_last_activity: int | None = None
    activity_status: str = "unmapped"
    # Discord handle from the cohort tracker (report/PDF export only).
    discord_username: str | None = None
    # THIS week's task counts — the weekly PDF columns/filters use these,
    # while total_tasks/completed_tasks above stay curriculum-wide.
    week_total_tasks: int = 0
    week_completed_tasks: int = 0
    week_pending_tasks: int = 0
    # Exact pending task IDs for the week (e.g. ["P0.1", "P0.4"]).
    pending_task_ids: list[str] = []
    # Weeks 1..N totals for the cumulative PDF export scope. The week_* fields
    # above stay the single-week values used by this_week exports and reports.
    cumulative_total_tasks: int = 0
    cumulative_completed_tasks: int = 0
    cumulative_pending_tasks: int = 0
    cumulative_pending_task_ids: list[str] = []


class WeeklyReport(BaseModel):
    cohort: str
    week_number: int
    week_title: str | None = None
    total_students: int
    total_available_tasks: int
    students_with_at_least_one_task: int
    total_completed_records: int
    total_pending_records: int
    overall_completion_percent: float
    total_merged_prs: int
    total_exp: int
    due_date: datetime | None = None
    rows: list[StudentReportRow]


# -- admin -----------------------------------------------------------------


class SyncRunResponse(BaseModel):
    trigger: str
    status: str
    prs_scanned: int
    new_prs: int
    merged_prs_processed: int
    task_records_added: int
    exp_transactions_created: int
    invalid_task_mappings: int
    unknown_contributors: int
    api_calls: int
    errors: list[str]


class SyncStatusResponse(BaseModel):
    running: bool
    last_success_at: datetime | None
    next_run_at: datetime | None
    last_error: str | None
    backfill_complete: bool
    interval_minutes: int
    recent_runs: list[dict]


class ChangedFile(BaseModel):
    """One file touched by a PR (Feature 1 sanity summary)."""

    path: str
    additions: int
    deletions: int
    changes: int


class CommitEvidence(BaseModel):
    """One commit of the PR under inspection (Feature 5 evidence drawer).

    Read straight from the ``pull_request_commits`` rows sync already stores —
    no GitHub call happens while the queue is being listed.
    """

    sha: str
    message: str | None = None
    author_login: str | None = None
    authored_at: datetime | None = None


class VerificationItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: str
    payload: str | None
    detail: str | None
    status: str
    created_at: datetime
    pr_number: int | None = None
    pr_title: str | None = None
    author_login: str | None = None
    # Feature 1 — folder-ownership / anti-farming flags and the file summary
    # they were computed from (empty for a clean PR and for queue kinds that
    # are not sanity-related).
    flags: list[str] = []
    changed_files: list[ChangedFile] = []
    # Feature 5 — inline PR evidence for the "Inspect Evidence" drawer. All of
    # it comes from rows sync already persists, so listing the queue costs
    # zero extra GitHub API calls (unauthenticated budget is 60 req/hr).
    pr_body: str | None = None
    pr_html_url: str | None = None
    merged: bool = False
    merged_at: datetime | None = None
    # Who merged it — only the GitHub PR *detail* endpoint carries this, so
    # rows synced before Feature 5 may have it NULL ("not recorded").
    merged_by: str | None = None
    commits: list[CommitEvidence] = []


class ResolveRequest(BaseModel):
    action: str  # dismiss | add_task | reject
    task_id: int | None = None
    # `resolution_note` is an accepted alias of `reason` (spec: the rejection
    # reason may arrive under either name). Validation lives in the router so
    # the right status code is chosen: `reject` needs a non-blank reason (400),
    # while the other actions keep their historical "reason field required"
    # contract (422 when neither field is present at all).
    reason: str | None = None
    resolution_note: str | None = None

    def effective_reason(self) -> str:
        return (self.reason or "").strip() or (self.resolution_note or "").strip()


class StudentMappingRequest(BaseModel):
    github_username: str | None
    reason: str = ""


class LeaderAssignRequest(BaseModel):
    week_number: int
    role_kind: str = "review_lead"   # review_lead | platform_rotation
    student_id: int | None = None    # None => random selection
    notes: str = ""


class CorrectionRequest(BaseModel):
    student_id: int
    action: str          # add | remove
    task_id: int
    reason: str


class WeekSummary(BaseModel):
    """Admin list row for a week's deadline (Feature 2)."""

    week_number: int
    title: str
    due_date: datetime | None = None


class WeekDeadlineRequest(BaseModel):
    """Set (ISO datetime) or clear (null) a week's advisory deadline."""

    due_date: datetime | None = None


class ComplianceCutoffRequest(BaseModel):
    """Set (ISO datetime) or clear (null) the cohort's compliance cutoff."""

    compliance_cutoff_at: datetime | None = None


# -- Feature 6: weekly freeze + random spot-checks ---------------------------


class WeeklySnapshotResponse(BaseModel):
    """A frozen copy of a week's report/standings.

    ``rows`` is the full ``WeeklyReport`` exactly as it stood when the
    invigilator froze the week — later activity never rewrites it.
    """

    week_number: int
    frozen_at: datetime
    frozen_by: str | None = None   # the freezing admin's email
    rows: WeeklyReport


class SpotCheckSampleRequest(BaseModel):
    """Draw a random sample of merged PRs for code-quality review."""

    week_number: int
    count: int = 3   # clamped to 1..10 by the router


class SpotCheckReviewRequest(BaseModel):
    """Pass or flag a sampled PR. ``flagged`` requires a non-blank note
    (validated in the router so it can answer 400 instead of 422)."""

    status: Literal["passed", "flagged"]
    notes: str | None = None


class SpotCheckItem(BaseModel):
    """One sampled PR with its PR + student context inline."""

    id: int
    week_number: int
    pr_number: int
    pr_title: str | None = None
    html_url: str | None = None
    student_roll: str | None = None
    student_name: str | None = None
    status: str
    notes: str | None = None
    sampled_at: datetime
    reviewed_at: datetime | None = None
