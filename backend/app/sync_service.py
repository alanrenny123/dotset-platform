"""GitHub synchronization pipeline (spec Parts 5, 7, 15).

Idempotent, incremental, additive-only:

  list PRs -> upsert -> delta -> fetch commits -> resolve student ->
  extract tasks -> validate -> persist completions -> award EXP -> recompute

Guarantees:
  * A PR row is created at most once         (UNIQUE repo+pr_number)
  * EXP is paid at most once per PR          (UNIQUE repo+pr_number on ledger)
  * Task credit is earned at most once       (UNIQUE student_id+task_id)
  * Only state=closed AND merged_at pays EXP
  * Unknown contributors are queued, never guessed
  * Unknown task ids are queued, never invented
  * A failure never deletes or corrupts existing rows (additive upserts only)
  * Suspicious PRs are queued, never punished — sanity flags (Feature 1) are
    advisory and never alter EXP, task credit or historical rows
"""

from __future__ import annotations

import json
import logging
import re
import socket
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .config import settings
from .github_client import GitHubClient, GitHubError, PRRecord, RateLimitError
from .models import (
    Cohort,
    ExpTransaction,
    ExpTransactionSource,
    LeaderRoleKind,
    PullRequest,
    PullRequestCommit,
    QueueKind,
    QueueStatus,
    Student,
    SyncState,
    SynchronizationLog,
    SyncStatus,
    SyncTrigger,
    Task,
    TaskCompletion,
    VerificationQueue,
    utcnow,
)
from .task_parser import extract, find_de_roll_hint

log = logging.getLogger("dotset.sync")

EXP_PER_MERGED_PR = 4  # strict business rule, spec Part 6


# -- Feature 1: folder-ownership & anti-EXP-farming sanity ------------------
#
# Students commit inside students/{roll_no}/ with no zero padding
# (students/DE1, students/DE10 — never students/DE01).
STUDENT_FOLDER_RE = re.compile(r"^students/(DE\d+)/", re.IGNORECASE)
BURST_WINDOW = timedelta(minutes=10)

# Flag id -> invigilator-facing wording (mirrored by FLAG_LABEL in
# frontend/src/components/admin/VerificationPanel.tsx).
SANITY_FLAG_TEXT = {
    "outside_student_folder": "outside own student folder",
    "trivial_diff": "trivial diff (additions + deletions <= 2)",
    "duplicate_task_or_burst": "duplicate tasks / burst merge",
}


def compute_sanity_flags(
    *,
    own_folder: str,
    file_paths: list[str],
    additions: int,
    deletions: int,
    declared: set[str],
    held: set[str],
    nearby_declared: list[set[str]],
) -> list[str]:
    """Evaluate one merged PR for folder-ownership / farming patterns (Feature 1).

    Pure and side-effect free so it can be unit-tested with mocked file
    payloads. Advisory by design: a flag never changes EXP or task credit —
    it parks the PR in the verification queue for an invigilator.

      outside_student_folder  the PR touches another student's students/DE*/
                              folder, or modifies nothing inside the author's
                              own students/{roll_no}/ folder
      trivial_diff            additions + deletions <= 2 across all files
      duplicate_task_or_burst every declared task id is already credited by an
                              earlier PR, OR another merged PR of the same
                              student within 10 minutes overlaps the declared
                              tasks / this PR adds no new tasks (an empty
                              declaration counts as "no new tasks")

    Returns the flags in a stable order; an empty list means "clean".
    """
    flags: list[str] = []

    # 1. folder ownership
    own = own_folder.strip("/")
    own_segment = own.rsplit("/", 1)[-1] if own else ""
    own_l = own.lower()
    inside_own = False
    touched_other = False
    for path in file_paths:
        path_l = path.lower()
        # The trailing "/" keeps DE1 from claiming DE10's files.
        if path_l == own_l or path_l.startswith(own_l + "/"):
            inside_own = True
            continue
        match = STUDENT_FOLDER_RE.match(path)
        # Segment comparison is exact (case-insensitive), never a prefix match:
        # own "students/DE10" must not claim "students/DE1/..." and vice versa.
        if match and match.group(1).lower() != own_segment.lower():
            touched_other = True
    if touched_other or not inside_own:
        flags.append("outside_student_folder")

    # 2. trivial diff
    if additions + deletions <= 2:
        flags.append("trivial_diff")

    # 3. duplicate declaration / merge burst
    duplicate = bool(declared) and declared <= held
    burst = any((declared & other) or declared <= other for other in nearby_declared)
    if duplicate or burst:
        flags.append("duplicate_task_or_burst")

    return flags


@dataclass
class SyncResult:
    trigger: str = "schedule"
    status: str = "success"
    prs_scanned: int = 0
    new_prs: int = 0
    merged_prs_processed: int = 0
    task_records_added: int = 0
    exp_transactions_created: int = 0
    invalid_task_mappings: int = 0
    unknown_contributors: int = 0
    api_calls: int = 0
    errors: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "trigger": self.trigger,
            "status": self.status,
            "prs_scanned": self.prs_scanned,
            "new_prs": self.new_prs,
            "merged_prs_processed": self.merged_prs_processed,
            "task_records_added": self.task_records_added,
            "exp_transactions_created": self.exp_transactions_created,
            "invalid_task_mappings": self.invalid_task_mappings,
            "unknown_contributors": self.unknown_contributors,
            "api_calls": self.api_calls,
            "errors": self.errors,
        }


class SyncService:
    """Runs one synchronization pass. Never runs two concurrently (DB lock)."""

    def __init__(self, db: Session, client: GitHubClient | None = None) -> None:
        self.db = db
        self.client = client or GitHubClient()
        self.result = SyncResult()
        self._cohort: Cohort | None = None
        self._known_task_ids: set[str] | None = None
        self._task_by_taskid: dict[str, Task] | None = None

    # -- bootstrap helpers -------------------------------------------------

    @property
    def cohort(self) -> Cohort:
        if self._cohort is None:
            row = self.db.execute(select(Cohort).where(Cohort.status == "active")).scalar_one_or_none()
            if row is None:
                raise RuntimeError("No active cohort configured — run seed first.")
            self._cohort = row
        return self._cohort

    @property
    def known_task_ids(self) -> set[str]:
        if self._known_task_ids is None:
            rows = self.db.execute(select(Task.task_id).where(Task.cohort_id == self.cohort.id)).scalars()
            self._known_task_ids = set(rows)
        return self._known_task_ids

    @property
    def task_by_taskid(self) -> dict[str, Task]:
        if self._task_by_taskid is None:
            rows = self.db.execute(select(Task).where(Task.cohort_id == self.cohort.id)).scalars()
            self._task_by_taskid = {t.task_id: t for t in rows}
        return self._task_by_taskid

    def student_for_login(self, login: str) -> Student | None:
        return self.db.execute(
            select(Student).where(
                Student.cohort_id == self.cohort.id,
                func.lower(Student.github_username) == login.lower(),
            )
        ).scalar_one_or_none()

    # -- locking (duplicate-job prevention, spec 7.3) ----------------------

    def _acquire_lock(self, owner: str) -> bool:
        state = self.db.get(SyncState, 1)
        if state is None:
            state = SyncState(id=1)
            self.db.add(state)
            self.db.flush()

        now = utcnow()
        if state.running:
            # Steal locks older than 30 minutes (crashed worker).
            stale = state.lock_acquired_at is None or (
                state.lock_acquired_at.tzinfo is None
                and now.replace(tzinfo=None) - state.lock_acquired_at > timedelta(minutes=30)
            ) or (
                state.lock_acquired_at is not None
                and state.lock_acquired_at.tzinfo is not None
                and now - state.lock_acquired_at > timedelta(minutes=30)
            )
            if not stale:
                return False

        state.running = True
        state.lock_owner = owner
        state.lock_acquired_at = now
        self.db.commit()
        return True

    def _release_lock(self, *, success: bool, error: str | None = None) -> None:
        state = self.db.get(SyncState, 1)
        if state is None:
            return
        state.running = False
        state.lock_owner = None
        state.lock_acquired_at = None
        if success:
            state.last_success_at = utcnow()
            state.last_error = None
            state.next_run_at = utcnow() + timedelta(minutes=settings.sync_interval_minutes)
        elif error:
            state.last_error = error[:2000]
            state.next_run_at = utcnow() + timedelta(minutes=settings.sync_interval_minutes)
        self.db.commit()

    # -- main entry --------------------------------------------------------

    def run(self, trigger: SyncTrigger = SyncTrigger.schedule) -> SyncResult:
        owner = f"{socket.gethostname()}/{uuid.uuid4().hex[:8]}"
        self.result.trigger = trigger.value
        if not self._acquire_lock(owner):
            self.result.status = "skipped"
            self.result.errors.append("Another synchronization is already running.")
            return self.result

        log_row = SynchronizationLog(trigger=trigger, status=SyncStatus.running)
        self.db.add(log_row)
        self.db.commit()

        try:
            self._sync()
            self.result.api_calls = self.client.api_calls
            status = SyncStatus.success
            if self.result.errors:
                # Completed, but some calls failed (e.g. rate limited mid-run).
                status = SyncStatus.partial
            self.result.status = status.value
        except RateLimitError as exc:
            self.result.status = SyncStatus.partial.value
            self.result.errors.append(f"Rate limited: {exc}")
            self.result.api_calls = self.client.api_calls
            log.warning("Sync rate limited: %s", exc)
        except (GitHubError, RuntimeError) as exc:
            self.result.status = SyncStatus.failed.value
            self.result.errors.append(str(exc))
            self.result.api_calls = self.client.api_calls
            log.error("Sync failed: %s", exc)
        except Exception as exc:  # noqa: BLE001 - never let a sync crash the app
            self.result.status = SyncStatus.failed.value
            self.result.errors.append(f"Unexpected error: {exc}")
            self.result.api_calls = self.client.api_calls
            log.exception("Sync unexpected failure")
        finally:
            # Even an interrupted (rate-limited) run persisted real rows, so
            # the display projection must be rebuilt before we report.
            try:
                self.recompute_projection()
            except Exception:  # noqa: BLE001 - never mask the sync result
                log.exception("Projection rebuild failed after sync")

            # Persist counters + release lock. On failure nothing was rolled
            # back destructively: all writes are additive upserts.
            log_row.status = SyncStatus(self.result.status) if self.result.status in (
                "success", "partial", "failed", "running"
            ) else SyncStatus.partial
            log_row.finished_at = utcnow()
            log_row.prs_scanned = self.result.prs_scanned
            log_row.new_prs = self.result.new_prs
            log_row.merged_prs_processed = self.result.merged_prs_processed
            log_row.task_records_added = self.result.task_records_added
            log_row.exp_transactions_created = self.result.exp_transactions_created
            log_row.invalid_task_mappings = self.result.invalid_task_mappings
            log_row.unknown_contributors = self.result.unknown_contributors
            log_row.api_calls = self.result.api_calls
            log_row.rate_limit_remaining = self.client.rate_limit.remaining
            log_row.error_detail = "\n".join(self.result.errors)[:4000] or None
            self.db.commit()

            self._release_lock(
                success=self.result.status == "success",
                error="\n".join(self.result.errors) or None,
            )

        return self.result

    # -- the pipeline ------------------------------------------------------

    def _sync(self) -> None:
        cohort = self.cohort
        repo = self.client.repo_full_name

        prs = list(self.client.iter_pull_requests(state="all"))
        self.result.prs_scanned = len(prs)

        # Only PRs that are new or whose merge state changed need commit fetches.
        delta: list[tuple[PRRecord, bool]] = []  # (record, is_new)
        for record in prs:
            existing = self.db.execute(
                select(PullRequest).where(
                    PullRequest.repo_full_name == repo,
                    PullRequest.pr_number == record.number,
                )
            ).scalar_one_or_none()

            if existing is None:
                delta.append((record, True))
                continue

            changed = (
                existing.merged != record.merged
                or existing.state.value != record.state
                or existing.merged_at != record.merged_at
                or existing.title != record.title
            )
            if changed:
                delta.append((record, False))

        for record, is_new in delta:
            try:
                # Each PR is atomic: a failure rolls back to the savepoint so
                # the PR stays untouched and is retried on the next run. This
                # is what makes an interrupted backfill safely resumable.
                with self.db.begin_nested():
                    self._process_pr(record)
                if is_new:
                    self.result.new_prs += 1
            except RateLimitError:
                raise  # stop cleanly; already-processed PRs stay committed
            except GitHubError as exc:
                # One bad PR must not abort the whole run.
                self.result.errors.append(f"PR #{record.number}: {exc}")
                log.warning("Skipping PR #%s: %s", record.number, exc)

        # Projection is rebuilt once in run()'s finally block.

    def _process_pr(self, record: PRRecord) -> None:
        repo = self.client.repo_full_name

        pr = self.db.execute(
            select(PullRequest).where(
                PullRequest.repo_full_name == repo,
                PullRequest.pr_number == record.number,
            )
        ).scalar_one_or_none()

        # A row that already existed AND was already merged is history: its
        # changed files are never fetched again (Feature 1 rate-limit budget —
        # only newly discovered or newly merged PRs are inspected).
        already_merged = pr is not None and bool(pr.merged)

        if pr is None:
            pr = PullRequest(repo_full_name=repo, pr_number=record.number, author_login=record.author_login)
            self.db.add(pr)

        pr.title = record.title
        pr.body = record.body
        pr.state = record.state  # type: ignore[assignment]
        pr.merged = record.merged
        pr.merged_at = record.merged_at
        pr.closed_at = record.closed_at
        pr.author_login = record.author_login
        pr.head_ref = record.head_ref
        pr.html_url = record.html_url
        pr.last_synced_at = utcnow()
        self.db.flush()

        # -- merged_by (Feature 5 evidence) ---------------------------------
        # GitHub's LIST endpoint omits `merged_by` entirely (verified live), so
        # for a PR that is newly discovered or newly merged we pay ONE detail
        # call to learn who merged it. Rows that were already merged before
        # this feature stay NULL forever (Feature 1 rate-limit budget: only
        # newly discovered / newly merged PRs are ever re-fetched). Evidence
        # only — never scored.
        if record.merged and pr.merged_by is None:
            if record.merged_by is not None:
                pr.merged_by = record.merged_by  # future list payloads
            elif not already_merged:
                pr.merged_by = self.client.get_pull_request(record.number).merged_by
            self.db.flush()

        # -- commits (needed for task extraction; merged PRs only) ----------
        commit_messages: list[str] = []
        if record.merged:
            existing_shas = {
                c.commit_sha for c in self.db.execute(
                    select(PullRequestCommit).where(PullRequestCommit.pr_id == pr.id)
                ).scalars()
            }
            for commit in self.client.iter_pr_commits(record.number):
                if commit.sha in existing_shas:
                    commit_messages.append(commit.message or "")
                    continue
                self.db.add(
                    PullRequestCommit(
                        pr_id=pr.id,
                        commit_sha=commit.sha,
                        message=commit.message,
                        author_login=commit.author_login,
                        committed_at=commit.committed_at,
                    )
                )
                commit_messages.append(commit.message or "")
            self.db.flush()
        else:
            commit_messages = [
                c.message or "" for c in pr.commits
            ]

        # -- resolve student ------------------------------------------------
        student = self.student_for_login(record.author_login)
        if student is not None:
            pr.student_id = student.id
        else:
            pr.student_id = None
            if record.merged:
                self._enqueue(
                    pr,
                    QueueKind.unknown_contributor,
                    payload=record.author_login,
                    detail=(
                        f"GitHub user '{record.author_login}' opened merged PR "
                        f"#{record.number} but is not mapped to any student. "
                        f"Roll hint in text: {find_de_roll_hint(record.title, record.body)}"
                    ),
                )
                self.result.unknown_contributors += 1

        # -- EXP: merged only, paid once ------------------------------------
        if record.merged:
            self.result.merged_prs_processed += 1
            if student is not None:
                already = self.db.execute(
                    select(ExpTransaction).where(
                        ExpTransaction.repo_full_name == repo,
                        ExpTransaction.pr_number == record.number,
                    )
                ).scalar_one_or_none()
                if already is None:
                    self.db.add(
                        ExpTransaction(
                            student_id=student.id,
                            repo_full_name=repo,
                            pr_number=record.number,
                            pr_id=pr.id,
                            source=ExpTransactionSource.github_merged,
                            amount=EXP_PER_MERGED_PR,
                            reason=f"Merged pull request #{record.number}",
                            processed_at=utcnow(),
                        )
                    )
                    self.result.exp_transactions_created += 1
                    self.db.flush()

        # -- task completions ----------------------------------------------
        if record.merged and student is not None:
            extraction = extract(
                title=record.title,
                body=record.body,
                commit_messages=commit_messages,
                known_task_ids=self.known_task_ids,
            )

            # Feature 1 — folder-ownership & anti-farming sanity. Advisory:
            # flags only park the PR in the verification queue; the EXP block
            # above and the task credit below are untouched. Runs before the
            # credit lands so "already completed in an earlier PR" excludes
            # this PR's own completions.
            self._evaluate_sanity(
                pr,
                record,
                student,
                declared=set(extraction.valid_task_ids),
                already_merged=already_merged,
            )

            for tid in extraction.valid_task_ids:
                task = self.task_by_taskid.get(tid)
                if task is None:
                    continue
                existing = self.db.execute(
                    select(TaskCompletion).where(
                        TaskCompletion.student_id == student.id,
                        TaskCompletion.task_id == task.id,
                    )
                ).scalar_one_or_none()
                if existing is None:
                    self.db.add(
                        TaskCompletion(
                            student_id=student.id,
                            task_id=task.id,
                            pr_id=pr.id,
                        )
                    )
                    self.result.task_records_added += 1
                    self.db.flush()
                # Duplicate in a later PR: credit already held (spec 5.3).
                # EXP was still awarded above — that separation is intentional.

            for tid in extraction.invalid_task_ids:
                self.result.invalid_task_mappings += 1
                self._enqueue(
                    pr,
                    QueueKind.invalid_task_id,
                    payload=tid,
                    detail=f"Task id '{tid}' in PR #{record.number} is not in the curriculum.",
                )

            if not extraction.has_any_declaration:
                self._enqueue(
                    pr,
                    QueueKind.no_task_declared,
                    payload=None,
                    detail=(
                        f"Merged PR #{record.number} by {record.author_login} declares no "
                        f"recognisable task id. EXP awarded; task credit pending manual verification."
                    ),
                )

    def _enqueue(self, pr: PullRequest, kind: QueueKind, payload: str | None, detail: str) -> None:
        """Add to verification queue. Duplicate-safe on (pr, kind, payload)."""
        existing = self.db.execute(
            select(VerificationQueue).where(
                VerificationQueue.pr_id == pr.id,
                VerificationQueue.kind == kind,
                VerificationQueue.payload == payload,
            )
        ).scalar_one_or_none()
        if existing is None:
            self.db.add(
                VerificationQueue(
                    pr_id=pr.id,
                    cohort_id=self.cohort.id,
                    kind=kind,
                    payload=payload,
                    detail=detail,
                    status=QueueStatus.pending,
                )
            )
            self.db.flush()
        elif existing.status == QueueStatus.pending:
            existing.detail = detail  # refresh, still pending
            self.db.flush()

    # -- sanity checks (Feature 1: anti-EXP farming) ------------------------

    def _evaluate_sanity(
        self,
        pr: PullRequest,
        record: PRRecord,
        student: Student,
        declared: set[str],
        already_merged: bool,
    ) -> None:
        """Folder-ownership & sanity flags for one newly merged PR.

        Called only for merged PRs with a mapped student, and only when the PR
        is newly discovered or newly merged (`already_merged` False) and has
        never been evaluated (`flags IS NULL`). That pair of guards is what
        keeps the ~131 historical PRs out of the files endpoint: a sync
        fetches changed files only for work that arrived since the last run.

        RateLimitError propagates to _sync, which rolls this PR back to its
        savepoint — exactly the semantics of the commit fetch — so the PR is
        retried intact on the next run. Any other GitHubError skips just this
        PR. EXP and task credit are never modified here.
        """
        if already_merged or pr.flags is not None:
            return

        files = self.client.get_pr_files(record.number)
        pr.changed_files = [
            {
                "path": f.path,
                "additions": f.additions,
                "deletions": f.deletions,
                "changes": f.changes,
            }
            for f in files
        ]
        if not files:
            # Nothing to inspect: record "evaluated, clean" so the files
            # endpoint is never called twice for this PR.
            pr.flags = []
            self.db.flush()
            return

        flags = compute_sanity_flags(
            own_folder=(student.folder_path or f"students/{student.roll_no}").strip("/"),
            file_paths=[f.path for f in files],
            additions=sum(f.additions for f in files),
            deletions=sum(f.deletions for f in files),
            declared=declared,
            held=self._held_task_ids(student, pr),
            nearby_declared=self._nearby_declared_tasks(student, record, pr),
        )
        pr.flags = flags
        self.db.flush()

        if flags:
            total_add = sum(f.additions for f in files)
            total_del = sum(f.deletions for f in files)
            self._enqueue(
                pr,
                QueueKind.pr_sanity,
                payload=",".join(flags),
                detail=(
                    f"PR #{record.number} by {record.author_login} ({student.roll_no}) "
                    f"flagged: {', '.join(SANITY_FLAG_TEXT[f] for f in flags)} — "
                    f"{len(files)} file(s), +{total_add} -{total_del}. "
                    "EXP and task credit are unchanged; invigilator review required."
                ),
            )

    def _held_task_ids(self, student: Student, pr: PullRequest) -> set[str]:
        """Task ids the student already holds credit for, excluding this PR."""
        rows = self.db.execute(
            select(Task.task_id)
            .join(TaskCompletion, TaskCompletion.task_id == Task.id)
            .where(
                TaskCompletion.student_id == student.id,
                or_(
                    TaskCompletion.pr_id.is_(None),  # manual credit counts as held
                    TaskCompletion.pr_id != pr.id,
                ),
            )
        ).scalars()
        return set(rows)

    def _nearby_declared_tasks(
        self, student: Student, record: PRRecord, pr: PullRequest
    ) -> list[set[str]]:
        """Declared task sets of the student's other merged PRs within ±10 min.

        Re-extracted locally from stored title/body/commits — no API calls.
        """
        if record.merged_at is None:
            return []
        others = self.db.execute(
            select(PullRequest).where(
                PullRequest.student_id == student.id,
                PullRequest.merged.is_(True),
                PullRequest.id != pr.id,
                PullRequest.merged_at >= record.merged_at - BURST_WINDOW,
                PullRequest.merged_at <= record.merged_at + BURST_WINDOW,
            )
        ).scalars()
        out: list[set[str]] = []
        for other in others:
            extraction = extract(
                title=other.title,
                body=other.body,
                commit_messages=[c.message or "" for c in other.commits],
                known_task_ids=self.known_task_ids,
            )
            out.append(set(extraction.valid_task_ids))
        return out

    # -- projection rebuild ------------------------------------------------

    def recompute_projection(self) -> None:
        """Rebuild cached student totals from the ledgers.

        Source of truth: exp_transactions and task_completions. The cached
        columns are display projections only and are always recomputed, never
        incremented, so a re-run cannot drift.
        """
        cohort = self.cohort
        students = list(self.db.execute(select(Student).where(Student.cohort_id == cohort.id)).scalars())

        for student in students:
            exp = self.db.execute(
                select(func.coalesce(func.sum(ExpTransaction.amount), 0)).where(
                    ExpTransaction.student_id == student.id
                )
            ).scalar_one()
            # Only PR payouts count as merged PRs — a historical baseline row
            # carries EXP but no PR, so it must not inflate this counter.
            merged = self.db.execute(
                select(func.count(ExpTransaction.id)).where(
                    ExpTransaction.student_id == student.id,
                    ExpTransaction.source == ExpTransactionSource.github_merged,
                )
            ).scalar_one()
            completed = self.db.execute(
                select(func.count(TaskCompletion.id)).where(TaskCompletion.student_id == student.id)
            ).scalar_one()

            student.exp_total = int(exp)
            student.merged_pr_count = int(merged)
            student.completed_task_count = int(completed)

        # Deterministic ranking: EXP desc -> earlier last merge wins -> roll_no asc.
        # (Documented tie-break, spec Part 9.5.)
        def sort_key(s: Student) -> tuple:
            # Tie-break uses PR payouts only: "earliest last merged PR wins".
            # A historical baseline has no merge date and must not skew it.
            last_merge = self.db.execute(
                select(func.max(ExpTransaction.processed_at)).where(
                    ExpTransaction.student_id == s.id,
                    ExpTransaction.source == ExpTransactionSource.github_merged,
                )
            ).scalar_one()
            return (-s.exp_total, last_merge or datetime.max.replace(tzinfo=timezone.utc), s.roll_no)

        ordered = sorted(students, key=sort_key)
        for index, student in enumerate(ordered, start=1):
            student.rank = index

        self.db.flush()
        self.db.commit()


def resolve_verification(
    db: Session,
    *,
    queue_id: int,
    action: str,
    task_id: int | None,
    actor_id: int | None,
    reason: str,
    actor_email: str | None = None,
) -> None:
    """Admin resolution of a queued item. Always writes an audit row.

    Feature 5 adds ``action='reject'``: the invigilator inspected the PR
    evidence and ruled the claim invalid. A rejection

      * requires a non-blank reason (the router enforces it too; this layer
        re-checks so every caller is covered) — blank => ValueError -> 400,
      * sets status ``rejected`` and records who decided and when,
      * NEVER grants a task completion / EXP / streak (no TaskCompletion row
        is touched), and
      * writes an audit_logs row carrying the reason, the PR + student
        context and the admin actor.
    """
    from .models import AuditLog, ManualTaskCorrection  # local import avoids cycle

    item = db.get(VerificationQueue, queue_id)
    if item is None:
        raise ValueError("Verification item not found")

    reason = (reason or "").strip()
    prior_status = item.status.value  # captured before the verdict mutates it

    if action == "dismiss":
        item.status = QueueStatus.dismissed
        item.resolution = reason
    elif action == "reject":
        # Feature 5 — explicit rejection. Blank reason is a contract
        # violation: an unexplained rejection is indistinguishable from
        # silently dropping the student's claim.
        if not reason:
            raise ValueError("A non-blank rejection reason is required")
        item.status = QueueStatus.rejected
        item.resolution = reason
    elif action in ("add_task", "move_task"):
        if task_id is None:
            raise ValueError("task_id required for add_task/move_task")
        if item.pr is None or item.pr.student_id is None:
            raise ValueError("PR has no resolved student; map the contributor first")

        task = db.get(Task, task_id)
        if task is None:
            raise ValueError("Task not found")

        existing = db.execute(
            select(TaskCompletion).where(
                TaskCompletion.student_id == item.pr.student_id,
                TaskCompletion.task_id == task.id,
            )
        ).scalar_one_or_none()
        if existing is None:
            db.add(
                TaskCompletion(
                    student_id=item.pr.student_id,
                    task_id=task.id,
                    pr_id=item.pr.id,
                    source="manual",  # type: ignore[arg-type]
                )
            )
        db.add(
            ManualTaskCorrection(
                student_id=item.pr.student_id,
                old_task_id=None,
                new_task_id=task.id,
                action="add",
                reason=reason,
                actor_id=actor_id,
            )
        )
        item.status = QueueStatus.resolved
        item.resolution = reason
    else:
        raise ValueError(f"Unknown action: {action}")

    # Who decided and when — populated for every resolution so the drawer and
    # the audit trail agree (the columns existed but were never filled in).
    item.resolved_by = actor_id
    item.resolved_at = utcnow()

    if action == "reject":
        # Feature 5 — the audit row IS the accountability record: the reason,
        # the PR + student context it was about, and the admin who ruled.
        pr = item.pr
        student = pr.student if pr else None
        after = {
            "action": "reject",
            "reason": reason,
            "queue_kind": item.kind.value,
            "payload": item.payload,
            "pr_number": pr.pr_number if pr else None,
            "pr_title": pr.title if pr else None,
            "author_login": pr.author_login if pr else None,
            "merged_by": pr.merged_by if pr else None,
            "student_id": student.id if student else None,
            "student_roll_no": student.roll_no if student else None,
            "tasks_granted": 0,
            "status": item.status.value,
        }
        db.add(
            AuditLog(
                actor_id=actor_id,
                actor_email=actor_email,
                action="verification.reject",
                entity="verification_queue",
                entity_id=str(item.id),
                before_json=json.dumps({"status": prior_status}),
                after_json=json.dumps(after, default=str, ensure_ascii=False),
            )
        )
    else:
        db.add(
            AuditLog(
                actor_id=actor_id,
                actor_email=actor_email,
                action=f"verification.{action}",
                entity="verification_queue",
                entity_id=str(item.id),
                after_json=f"{{'task_id': {task_id}, 'reason': {reason!r}}}",
            )
        )
    db.commit()
