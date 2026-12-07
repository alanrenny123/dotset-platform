"""DOTSET database schema.

21 tables. The business rules are encoded as database constraints wherever
possible, so a rule cannot be violated even by a bug in application code:

  * A PR pays EXP at most once          -> UNIQUE(repo_full_name, pr_number) on exp_transactions
  * A student earns task credit once    -> UNIQUE(student_id, task_id) on task_completions
  * EXP comes from merged PRs, or from one audited historical baseline per
    student for Excel-verified work that has no attributable PR
    -> exp_transactions.source ('github_merged' | 'historical_backfill'),
       never a fabricated pull_requests row
  * Completion references a valid task  -> FK task_id -> tasks.id (RESTRICT)
  * Manual corrections keep history     -> manual_task_corrections + immutable audit_logs
  * A week's standings freeze once      -> UNIQUE(cohort_id, week_id) on weekly_snapshots
  * A PR is spot-checked at most once   -> UNIQUE(cohort_id, pr_id) on spot_checks

Task completion, merged-PR count and EXP are three separate metrics and are
never conflated in this schema.
"""

from __future__ import annotations

import enum
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    """Timezone-aware UTC now. All timestamps in this schema are UTC."""
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------


class UserRole(str, enum.Enum):
    admin = "admin"
    student = "student"
    lead = "lead"


class CohortStatus(str, enum.Enum):
    active = "active"
    upcoming = "upcoming"   # Rust, UI/UX — shown but not activated
    archived = "archived"


class EnrollmentStatus(str, enum.Enum):
    enrolled = "enrolled"
    withdrawn = "withdrawn"
    completed = "completed"


class PRState(str, enum.Enum):
    open = "open"
    closed = "closed"


class LeaderRoleKind(str, enum.Enum):
    review_lead = "review_lead"          # the weekly PR reviewer
    platform_rotation = "platform_rotation"  # the 2-4 student platform group


class LeaderAssignSource(str, enum.Enum):
    random = "random"
    admin = "admin"


class TaskCompletionSource(str, enum.Enum):
    auto = "auto"        # parsed from GitHub
    manual = "manual"    # admin correction


class ExpTransactionSource(str, enum.Enum):
    """Where an EXP ledger row came from.

    ``github_merged``  — paid by sync for one merged PR (the normal path).
    ``historical_backfill`` — audited pre-platform baseline for work that is
    verified in the cohort's manual Excel tracker but has no attributable
    merged PR (never fabricated as a pull_requests row).
    """

    github_merged = "github_merged"
    historical_backfill = "historical_backfill"


class QueueKind(str, enum.Enum):
    no_task_declared = "no_task_declared"
    unknown_contributor = "unknown_contributor"
    invalid_task_id = "invalid_task_id"
    conflicting_task = "conflicting_task"
    # Feature 1 — folder-ownership & anti-EXP-farming sanity flags. Advisory
    # only: a flagged PR keeps its EXP and task credit; an invigilator reviews
    # it here (see sync_service.compute_sanity_flags).
    pr_sanity = "pr_sanity"


class QueueStatus(str, enum.Enum):
    pending = "pending"
    resolved = "resolved"
    dismissed = "dismissed"
    # Feature 5 — explicit rejection: the invigilator inspected the evidence
    # and ruled the claim invalid. Distinct from `dismissed` (parked without
    # a verdict). Never credits a task; a non-blank reason is mandatory and
    # the whole decision lands in audit_logs.
    rejected = "rejected"


class SyncStatus(str, enum.Enum):
    running = "running"
    success = "success"
    partial = "partial"   # completed with rate-limit / API degradation
    failed = "failed"


class SpotCheckStatus(str, enum.Enum):
    """Feature 6 — random code-quality spot-check verdict.

    ``pending``  — sampled, awaiting an invigilator's review.
    ``passed``   — reviewed; the PR's code quality is fine (notes optional).
    ``flagged``  — reviewed with a PROBLEM; a non-blank note is mandatory and
                   the whole verdict lands in ``audit_logs``.
    """

    pending = "pending"
    passed = "passed"
    flagged = "flagged"


class SyncTrigger(str, enum.Enum):
    schedule = "schedule"
    manual = "manual"
    backfill = "backfill"


# ---------------------------------------------------------------------------
# Identity & cohort
# ---------------------------------------------------------------------------


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(512), nullable=False)
    role: Mapped[UserRole] = mapped_column(Enum(UserRole, name="user_role"), nullable=False)
    display_name: Mapped[str | None] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    student_id: Mapped[int | None] = mapped_column(ForeignKey("students.id", ondelete="SET NULL"))

    student: Mapped["Student | None"] = relationship(back_populates="user")


class Cohort(Base):
    __tablename__ = "cohorts"

    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    status: Mapped[CohortStatus] = mapped_column(
        Enum(CohortStatus, name="cohort_status"), default=CohortStatus.active, nullable=False
    )
    repo_owner: Mapped[str | None] = mapped_column(String(255))
    repo_name: Mapped[str | None] = mapped_column(String(255))
    duration_weeks: Mapped[int] = mapped_column(Integer, default=15, nullable=False)
    start_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Feature 4 — post-launch commit/PR format compliance tracker (advisory).
    #   NULL         = tracking disabled: EVERY merged PR is grandfathered and
    #                  compliance_percent stays None (the pre-launch state)
    #   < timestamp  = merged PRs before it are grandfathered (never penalized);
    #                  PRs at/after it are scored against the task format
    compliance_cutoff_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    weeks: Mapped[list["Week"]] = relationship(back_populates="cohort", order_by="Week.week_number")


class Student(Base):
    __tablename__ = "students"
    __table_args__ = (
        UniqueConstraint("cohort_id", "roll_no", name="uq_students_cohort_roll"),
        # A GitHub username may only be mapped to one student.
        UniqueConstraint("github_username", name="uq_students_github_username"),
        CheckConstraint("github_username IS NULL OR github_username <> ''", name="ck_students_github_nonempty"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    roll_no: Mapped[str] = mapped_column(String(16), nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    github_username: Mapped[str | None] = mapped_column(String(255), index=True)
    discord_username: Mapped[str | None] = mapped_column(String(255))
    avatar_url: Mapped[str | None] = mapped_column(String(512))
    folder_path: Mapped[str | None] = mapped_column(String(255))   # e.g. students/DE15
    enrollment_status: Mapped[EnrollmentStatus] = mapped_column(
        Enum(EnrollmentStatus, name="enrollment_status"), default=EnrollmentStatus.enrolled, nullable=False
    )

    # Denormalized projections, rebuilt after every sync. Source of truth is
    # exp_transactions / task_completions — these are caches only.
    exp_total: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    merged_pr_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completed_task_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rank: Mapped[int | None] = mapped_column(Integer, index=True)

    mapping_confidence: Mapped[str | None] = mapped_column(String(16))  # confirmed|likely|unknown
    mapping_evidence: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    cohort: Mapped["Cohort"] = relationship(back_populates="students")
    user: Mapped["User | None"] = relationship(back_populates="student", uselist=False)
    folder_assignments: Mapped[list["StudentFolderAssignment"]] = relationship(
        back_populates="student", cascade="all, delete-orphan"
    )


Cohort.students = relationship("Student", back_populates="cohort", order_by="Student.roll_no")


class StudentFolderAssignment(Base):
    __tablename__ = "student_folder_assignments"
    __table_args__ = (
        UniqueConstraint("cohort_id", "folder_path", name="uq_folder_cohort_path"),
        UniqueConstraint("student_id", name="uq_folder_student"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    folder_path: Mapped[str] = mapped_column(String(255), nullable=False)  # students/DE15
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    student: Mapped["Student"] = relationship(back_populates="folder_assignments")


# ---------------------------------------------------------------------------
# Curriculum: Cohort -> Week -> Group -> Task
# ---------------------------------------------------------------------------


class Week(Base):
    __tablename__ = "weeks"
    __table_args__ = (UniqueConstraint("cohort_id", "week_number", name="uq_week_cohort_number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    # Feature 2 — advisory punctuality deadline. NULL = no deadline set, which
    # is every existing week until an admin opts in. NEVER affects EXP or the
    # Option 1 streak rule; it only labels completions on-time vs late.
    due_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    cohort: Mapped["Cohort"] = relationship(back_populates="weeks")
    groups: Mapped[list["TaskGroup"]] = relationship(
        back_populates="week", cascade="all, delete-orphan", order_by="TaskGroup.sort_order"
    )


class TaskGroup(Base):
    __tablename__ = "task_groups"
    __table_args__ = (
        UniqueConstraint("week_id", "name", name="uq_group_week_name"),
        UniqueConstraint("week_id", "sort_order", name="uq_group_week_sort"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    is_milestone: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    week: Mapped["Week"] = relationship(back_populates="groups")
    tasks: Mapped[list["Task"]] = relationship(
        back_populates="group", cascade="all, delete-orphan", order_by="Task.sort_order"
    )


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        # Task IDs like G0.1 are unique across the whole cohort.
        UniqueConstraint("cohort_id", "task_id", name="uq_task_cohort_taskid"),
        CheckConstraint("task_id ~ '^[GDBSPAd][0-9]{1,2}\\.[0-9]{1,2}$'", name="ck_task_id_format"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), nullable=False)
    group_id: Mapped[int] = mapped_column(ForeignKey("task_groups.id", ondelete="CASCADE"), nullable=False)
    task_id: Mapped[str] = mapped_column(String(16), nullable=False)   # G0.1
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    week: Mapped["Week"] = relationship()
    group: Mapped["TaskGroup"] = relationship(back_populates="tasks")


# ---------------------------------------------------------------------------
# GitHub evidence
# ---------------------------------------------------------------------------


class PullRequest(Base):
    __tablename__ = "pull_requests"
    __table_args__ = (
        # Idempotency anchor: a PR row can never be created twice.
        UniqueConstraint("repo_full_name", "pr_number", name="uq_pr_repo_number"),
        Index("ix_pr_merged", "merged_at"),
        Index("ix_pr_student", "student_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    repo_full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    pr_number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str | None] = mapped_column(Text)
    body: Mapped[str | None] = mapped_column(Text)
    state: Mapped[PRState] = mapped_column(Enum(PRState, name="pr_state"), nullable=False)
    # Spec Part 7.1: only state=closed AND merged_at IS NOT NULL counts.
    merged: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    merged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    author_login: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    head_ref: Mapped[str | None] = mapped_column(String(255))
    html_url: Mapped[str | None] = mapped_column(String(512))
    # Feature 5 — who merged it. Only the PR *detail* endpoint carries this
    # (the list endpoint omits it), so sync fills it from one detail call for
    # every newly discovered / newly merged PR. NULL = never fetched: rows
    # merged before Feature 5 keep it NULL (Feature 1's rate-limit budget
    # forbids re-fetching historical PRs). Evidence only — never scored.
    merged_by: Mapped[str | None] = mapped_column(String(255))

    student_id: Mapped[int | None] = mapped_column(
        ForeignKey("students.id", ondelete="SET NULL"), index=True
    )  # NULL = unidentified contributor (never guessed)

    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    last_synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    # Feature 1 — folder-ownership & anti-EXP-farming sanity (advisory only).
    #   NULL        = never evaluated (every historical PR stays NULL: files
    #                 are only fetched for newly discovered / newly merged PRs)
    #   []          = evaluated, nothing suspicious
    #   ["trivial_diff", ...] = flagged; a matching verification_queue row of
    #                 kind 'pr_sanity' is created for the invigilator
    flags: Mapped[list | None] = mapped_column(JSON, nullable=True)
    # File summary captured with the evaluation:
    #   [{"path": "students/DE1/x.md", "additions": 3, "deletions": 1, "changes": 4}]
    changed_files: Mapped[list | None] = mapped_column(JSON, nullable=True)

    student: Mapped["Student | None"] = relationship()
    commits: Mapped[list["PullRequestCommit"]] = relationship(
        back_populates="pull_request",
        cascade="all, delete-orphan",
        # Feature 5 — the evidence drawer lists commits in the order GitHub
        # returned them (sync insertion order), deterministically.
        order_by="PullRequestCommit.id",
    )


class PullRequestCommit(Base):
    __tablename__ = "pull_request_commits"
    __table_args__ = (
        UniqueConstraint("pr_id", "commit_sha", name="uq_commit_pr_sha"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    pr_id: Mapped[int] = mapped_column(ForeignKey("pull_requests.id", ondelete="CASCADE"), nullable=False)
    commit_sha: Mapped[str] = mapped_column(String(64), nullable=False)
    message: Mapped[str | None] = mapped_column(Text)
    author_login: Mapped[str | None] = mapped_column(String(255))
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    pull_request: Mapped["PullRequest"] = relationship(back_populates="commits")


class TaskCompletion(Base):
    """The single source of truth for 'student X completed task Y'."""

    __tablename__ = "task_completions"
    __table_args__ = (
        # Duplicate task credit is structurally impossible.
        UniqueConstraint("student_id", "task_id", name="uq_completion_student_task"),
        CheckConstraint("task_id IS NOT NULL", name="ck_completion_task_not_null"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="RESTRICT"), nullable=False)
    pr_id: Mapped[int | None] = mapped_column(ForeignKey("pull_requests.id", ondelete="SET NULL"))
    source: Mapped[TaskCompletionSource] = mapped_column(
        Enum(TaskCompletionSource, name="task_completion_source"), default=TaskCompletionSource.auto, nullable=False
    )
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    student: Mapped["Student"] = relationship()
    task: Mapped["Task"] = relationship()


class ExpTransaction(Base):
    """EXP ledger.

    Two kinds of row:

      * ``github_merged``        — one merged PR pays exactly 4 EXP, once
                                   (``UNIQUE(repo_full_name, pr_number)``).
      * ``historical_backfill``  — one audited baseline grant per student for
                                   Excel-verified work with no attributable PR.
                                   ``repo_full_name``/``pr_number`` are NULL
                                   because no PR exists; the partial unique
                                   index below caps it at ONE row per student,
                                   which is what makes the backfill re-runnable.
    """

    __tablename__ = "exp_transactions"
    __table_args__ = (
        # Pay-once guarantee: the same PR can never award EXP twice.
        UniqueConstraint("repo_full_name", "pr_number", name="uq_exp_repo_pr"),
        # PR rows are always the flat 4; only an audited baseline may differ.
        CheckConstraint(
            "source = 'historical_backfill' OR amount = 4",
            name="ck_exp_amount_is_four",
        ),
        CheckConstraint("amount > 0", name="ck_exp_positive"),
        Index("ix_exp_student", "student_id"),
        # At most one historical baseline per student (idempotency backstop).
        Index(
            "uq_exp_historical_per_student",
            "student_id",
            unique=True,
            postgresql_where=text("source = 'historical_backfill'"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    repo_full_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    pr_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    pr_id: Mapped[int | None] = mapped_column(ForeignKey("pull_requests.id", ondelete="SET NULL"))
    source: Mapped[ExpTransactionSource] = mapped_column(
        Enum(ExpTransactionSource, name="exp_transaction_source"),
        default=ExpTransactionSource.github_merged,
        nullable=False,
    )
    amount: Mapped[int] = mapped_column(Integer, nullable=False, default=4)
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="Successfully merged pull request")
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    student: Mapped["Student"] = relationship()


# ---------------------------------------------------------------------------
# Operations
# ---------------------------------------------------------------------------


class WeeklyLeader(Base):
    __tablename__ = "weekly_leaders"
    __table_args__ = (
        UniqueConstraint("week_id", "student_id", "role_kind", name="uq_leader_week_student_kind"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), nullable=False)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    role_kind: Mapped[LeaderRoleKind] = mapped_column(
        Enum(LeaderRoleKind, name="leader_role_kind"), nullable=False, default=LeaderRoleKind.review_lead
    )
    assign_source: Mapped[LeaderAssignSource] = mapped_column(
        Enum(LeaderAssignSource, name="leader_assign_source"),
        default=LeaderAssignSource.random,
        nullable=False,
    )
    assigned_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)

    student: Mapped["Student"] = relationship()
    week: Mapped["Week"] = relationship()


class SynchronizationLog(Base):
    __tablename__ = "synchronization_logs"
    __table_args__ = (Index("ix_sync_started", "started_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    trigger: Mapped[SyncTrigger] = mapped_column(
        Enum(SyncTrigger, name="sync_trigger"), nullable=False, default=SyncTrigger.schedule
    )
    status: Mapped[SyncStatus] = mapped_column(
        Enum(SyncStatus, name="sync_status"), nullable=False, default=SyncStatus.running
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # Counters reported by SYNC NOW (spec Part 7.3)
    prs_scanned: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    new_prs: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    merged_prs_processed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    task_records_added: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    exp_transactions_created: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    invalid_task_mappings: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    unknown_contributors: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    api_calls: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rate_limit_remaining: Mapped[int | None] = mapped_column(Integer)
    error_detail: Mapped[str | None] = mapped_column(Text)


class VerificationQueue(Base):
    """Ambiguous or unidentified contributions. Never invent task completion."""

    __tablename__ = "verification_queue"
    __table_args__ = (
        UniqueConstraint("pr_id", "kind", "payload", name="uq_queue_pr_kind_payload"),
        Index("ix_queue_status", "status"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    pr_id: Mapped[int | None] = mapped_column(ForeignKey("pull_requests.id", ondelete="CASCADE"))
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[QueueKind] = mapped_column(Enum(QueueKind, name="queue_kind"), nullable=False)
    payload: Mapped[str | None] = mapped_column(String(255))  # invalid task id / unknown login
    detail: Mapped[str | None] = mapped_column(Text)
    status: Mapped[QueueStatus] = mapped_column(
        Enum(QueueStatus, name="queue_status"), default=QueueStatus.pending, nullable=False
    )
    resolution: Mapped[str | None] = mapped_column(Text)
    resolved_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    pr: Mapped["PullRequest | None"] = relationship()


class ManualTaskCorrection(Base):
    """Admin corrections. Always writes an audit_logs row as well."""

    __tablename__ = "manual_task_corrections"

    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    old_task_id: Mapped[int | None] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"))
    new_task_id: Mapped[int | None] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(String(32), nullable=False)  # add | remove | move
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    student: Mapped["Student"] = relationship()


class WeeklySnapshot(Base):
    """Feature 6 — immutable end-of-week standings.

    ``rows_json`` is the full ``WeeklyReport`` as it stood at freeze time,
    so later activity can never rewrite what reviewers saw. The UNIQUE
    constraint makes a second freeze impossible: a frozen week cannot be
    silently overwritten (the endpoint answers 409 instead).
    """

    __tablename__ = "weekly_snapshots"
    __table_args__ = (UniqueConstraint("cohort_id", "week_id", name="uq_snapshot_cohort_week"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    week_id: Mapped[int] = mapped_column(ForeignKey("weeks.id", ondelete="CASCADE"), nullable=False)
    # Serialized WeeklyReport (cohort, totals, per-student rows).
    rows_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    frozen_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    frozen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    week: Mapped["Week"] = relationship()


class SpotCheck(Base):
    """Feature 6 — a randomly sampled merged PR up for code-quality review.

    Sampling never touches EXP, task credit or streaks: it only records
    "invigilator X should read PR Y". The UNIQUE constraint guarantees the
    same PR is never sampled twice for a cohort.
    """

    __tablename__ = "spot_checks"
    __table_args__ = (UniqueConstraint("cohort_id", "pr_id", name="uq_spotcheck_cohort_pr"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    cohort_id: Mapped[int] = mapped_column(ForeignKey("cohorts.id", ondelete="CASCADE"), nullable=False)
    # Audit round this sample belongs to (curriculum week, not a merge window).
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    pr_id: Mapped[int] = mapped_column(ForeignKey("pull_requests.id", ondelete="CASCADE"), nullable=False)
    # NULL = the sampled PR's author is not a mapped student (unmapped PRs
    # are only ever sampled when the mapped pool is exhausted).
    student_id: Mapped[int | None] = mapped_column(ForeignKey("students.id", ondelete="SET NULL"))
    status: Mapped[SpotCheckStatus] = mapped_column(
        Enum(SpotCheckStatus, name="spot_check_status"), default=SpotCheckStatus.pending, nullable=False
    )
    notes: Mapped[str | None] = mapped_column(Text)   # mandatory when status='flagged'
    sampled_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    sampled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    pr: Mapped["PullRequest"] = relationship()
    student: Mapped["Student | None"] = relationship()


class AuditLog(Base):
    """Immutable audit trail for every manual mutation."""

    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_created", "created_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    actor_email: Mapped[str | None] = mapped_column(String(255))
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    entity: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_id: Mapped[str | None] = mapped_column(String(64))
    before_json: Mapped[str | None] = mapped_column(Text)
    after_json: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class SyncState(Base):
    """Single-row runtime state: last success, next run, resumable cursor, lock."""

    __tablename__ = "sync_state"

    id: Mapped[int] = mapped_column(primary_key=True, default=1)
    running: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    lock_owner: Mapped[str | None] = mapped_column(String(64))
    lock_acquired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Resumable backfill cursor (unauthenticated rate limits are small)
    backfill_page: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    backfill_complete: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_error: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class UserSession(Base):
    """Server-side session records (spec Part 13: secure session management)."""

    __tablename__ = "user_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    user: Mapped["User"] = relationship()
