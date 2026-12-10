"""Admin + review-lead routes (spec Parts 3.4, 7.3, 8, 9.9, 9.10)."""

from __future__ import annotations

import json
import random
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..activity import activity_for_student, last_activity_map, ALL_STATUSES
from ..compliance import compliance_map, metrics_for
from ..punctuality import classify_timeliness
from ..models import (
    AuditLog,
    Cohort,
    ExpTransaction,
    LeaderAssignSource,
    LeaderRoleKind,
    ManualTaskCorrection,
    PullRequest,
    QueueStatus,
    SpotCheck,
    SpotCheckStatus,
    Student,
    SyncState,
    SynchronizationLog,
    SyncTrigger,
    Task,
    TaskCompletion,
    User,
    UserRole,
    VerificationQueue,
    Week,
    WeeklyLeader,
    WeeklySnapshot,
    utcnow,
)
from ..schemas import (
    CommitEvidence,
    ComplianceCutoffRequest,
    CorrectionRequest,
    LeaderAssignRequest,
    LeaderboardResponse,
    ResolveRequest,
    SpotCheckItem,
    SpotCheckReviewRequest,
    SpotCheckSampleRequest,
    StudentMappingRequest,
    SyncRunResponse,
    SyncStatusResponse,
    VerificationItem,
    WeekDeadlineRequest,
    WeekSummary,
    WeeklyReport,
    WeeklySnapshotResponse,
    StudentReportRow,
)
from ..security import hash_password
from ..sync_service import SyncService
from .auth import current_user

router = APIRouter(prefix="/api/admin")


def _require_admin(user: User = Depends(current_user)) -> User:
    if user.role != UserRole.admin:
        raise HTTPException(status_code=403, detail="Administrator access required")
    return user


def _require_lead_or_admin(user: User = Depends(current_user)) -> User:
    if user.role not in (UserRole.admin, UserRole.lead):
        raise HTTPException(status_code=403, detail="Review lead or administrator access required")
    return user


def _audit(db: Session, user: User, action: str, entity: str, entity_id, before=None, after=None) -> None:
    db.add(
        AuditLog(
            actor_id=user.id,
            actor_email=user.email,
            action=action,
            entity=entity,
            entity_id=str(entity_id) if entity_id is not None else None,
            before_json=json.dumps(before, default=str) if before is not None else None,
            after_json=json.dumps(after, default=str) if after is not None else None,
        )
    )


def _active_cohort(db: Session) -> Cohort:
    cohort = db.execute(select(Cohort).where(Cohort.status == "active")).scalar_one_or_none()
    if cohort is None:
        raise HTTPException(status_code=503, detail="No active cohort")
    return cohort


# -- synchronization (spec Part 7) ----------------------------------------


@router.post("/sync", response_model=SyncRunResponse, summary="SYNC NOW")
def sync_now(user: User = Depends(_require_admin)) -> SyncRunResponse:
    """Manual synchronization. Shares the lock with the scheduler so two jobs
    can never run at once (spec 7.3)."""
    from ..db import new_session

    db = new_session()
    try:
        service = SyncService(db)
        result = service.run(trigger=SyncTrigger.manual)
        return SyncRunResponse(**result.as_dict())
    finally:
        db.close()


@router.get("/sync/status", response_model=SyncStatusResponse)
def sync_status(user: User = Depends(_require_admin), db: Session = Depends(get_db)) -> SyncStatusResponse:
    from ..config import settings

    state = db.get(SyncState, 1)
    recent = db.execute(
        select(SynchronizationLog).order_by(SynchronizationLog.started_at.desc()).limit(10)
    ).scalars()

    return SyncStatusResponse(
        running=bool(state and state.running),
        last_success_at=state.last_success_at if state else None,
        next_run_at=state.next_run_at if state else None,
        last_error=state.last_error if state else None,
        backfill_complete=bool(state and state.backfill_complete),
        interval_minutes=settings.sync_interval_minutes,
        recent_runs=[
            {
                "id": r.id,
                "trigger": r.trigger.value,
                "status": r.status.value,
                "started_at": r.started_at.isoformat(),
                "finished_at": r.finished_at.isoformat() if r.finished_at else None,
                "new_prs": r.new_prs,
                "merged_prs_processed": r.merged_prs_processed,
                "task_records_added": r.task_records_added,
                "exp_transactions_created": r.exp_transactions_created,
                "invalid_task_mappings": r.invalid_task_mappings,
                "unknown_contributors": r.unknown_contributors,
                "api_calls": r.api_calls,
                "error_detail": r.error_detail,
            }
            for r in recent
        ],
    )


# -- students & mapping (spec Part 8) --------------------------------------


@router.get("/students")
def admin_students(user: User = Depends(_require_admin), db: Session = Depends(get_db)) -> dict:
    cohort = _active_cohort(db)
    students = list(
        db.execute(
            select(Student).where(Student.cohort_id == cohort.id).order_by(Student.roll_no)
        ).scalars()
    )
    # Unidentified contributors: merged PRs whose author is not mapped.
    unmapped = db.execute(
        select(PullRequest.author_login)
        .where(
            PullRequest.repo_full_name == f"{cohort.repo_owner}/{cohort.repo_name}",
            PullRequest.merged.is_(True),
            PullRequest.student_id.is_(None),
        )
        .group_by(PullRequest.author_login)
    ).scalars().all()

    # Feature 3 — inactivity radar from existing rows only (no GitHub calls).
    last_map = last_activity_map(db)
    now = datetime.now(timezone.utc)
    counts = {status: 0 for status in ALL_STATUSES}

    # Feature 4 — post-launch format compliance (also pure DB: PR titles +
    # pull_request_commits messages vs the cohort's curriculum task ids).
    compliance = compliance_map(db, cohort)

    students_out = []
    for s in students:
        info = activity_for_student(s.github_username, last_map.get(s.id), now)
        counts[info["activity_status"]] += 1
        students_out.append(
            {
                "id": s.id,
                "roll_no": s.roll_no,
                "full_name": s.full_name,
                "github_username": s.github_username,
                "mapping_confidence": s.mapping_confidence,
                "mapping_evidence": s.mapping_evidence,
                "exp_total": s.exp_total,
                "merged_pr_count": s.merged_pr_count,
                "completed_task_count": s.completed_task_count,
                "rank": s.rank,
                "folder_path": s.folder_path,
                **info,
                **metrics_for(compliance, s.id),
            }
        )

    return {
        "students": students_out,
        "unmapped_github_accounts": list(unmapped),
        "activity_counts": counts,
        "compliance_cutoff_at": cohort.compliance_cutoff_at,
    }


@router.put("/compliance/cutoff", summary="Set or clear the format-compliance cutoff (audited)")
def set_compliance_cutoff(
    payload: ComplianceCutoffRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    """Launch boundary for Feature 4 scoring (advisory only).

    NULL (or a PR merged before the cutoff) grandfathers those PRs — nothing
    historical is ever retroactively penalized. Never touches EXP, credit,
    streaks or deadlines.
    """
    cohort = _active_cohort(db)

    # datetime-local submits a naive string; pin it to UTC so the stored
    # boundary matches what the UI displays via format.ts (UTC).
    cutoff = payload.compliance_cutoff_at
    if cutoff is not None and cutoff.tzinfo is None:
        cutoff = cutoff.replace(tzinfo=timezone.utc)

    before = {"compliance_cutoff_at": cohort.compliance_cutoff_at}
    cohort.compliance_cutoff_at = cutoff
    _audit(
        db, user, "compliance.cutoff.update", "cohorts", cohort.id,
        before=before, after={"compliance_cutoff_at": cutoff},
    )
    db.commit()

    return {"ok": True, "compliance_cutoff_at": cohort.compliance_cutoff_at}


@router.put("/students/{student_id}/mapping", summary="Map GitHub username to student")
def set_mapping(
    student_id: int,
    payload: StudentMappingRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    student = db.get(Student, student_id)
    if student is None:
        raise HTTPException(status_code=404, detail="Student not found")

    before = {"github_username": student.github_username}

    new_login = (payload.github_username or "").strip() or None
    if new_login:
        owner = db.execute(
            select(Student).where(
                Student.github_username == new_login, Student.id != student_id
            )
        ).scalar_one_or_none()
        if owner is not None:
            raise HTTPException(
                status_code=409,
                detail=f"{new_login} is already mapped to {owner.roll_no}",
            )

    student.github_username = new_login
    student.mapping_confidence = "confirmed" if new_login else "unknown"
    student.mapping_evidence = payload.reason or ("manually set" if new_login else "cleared")

    _audit(db, user, "student.mapping.update", "student", student_id,
           before=before, after={"github_username": new_login, "reason": payload.reason})
    db.commit()

    # Re-resolve any PRs from this author so previously unidentified work counts.
    if new_login:
        _reattach_prs(db, student)

    return {"ok": True, "student_id": student_id, "github_username": new_login}


def _reattach_prs(db: Session, student: Student) -> None:
    """Attach existing PRs from a newly-mapped login, then recompute totals."""
    prs = db.execute(
        select(PullRequest).where(func.lower(PullRequest.author_login) == student.github_username.lower())
    ).scalars()
    changed = False
    for pr in prs:
        if pr.student_id != student.id:
            pr.student_id = student.id
            changed = True
    if changed:
        db.commit()
        SyncService(db).recompute_projection()


@router.get("/tasks", summary="Curriculum tasks with internal ids (for manual credit)")
def admin_tasks(user: User = Depends(_require_admin), db: Session = Depends(get_db)) -> dict:
    cohort = _active_cohort(db)
    rows = db.execute(
        select(Task)
        .where(Task.cohort_id == cohort.id)
        .join(Week, Week.id == Task.week_id)
        .order_by(Week.week_number, Task.sort_order)
    ).scalars()
    return {
        "tasks": [
            {"id": t.id, "task_id": t.task_id, "name": t.name, "week": t.week.week_number}
            for t in rows
        ]
    }


# -- verification queue (spec Parts 5.2, 8) --------------------------------


@router.get("/verification", response_model=list[VerificationItem])
def verification_queue(
    status: str = "pending",
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> list[VerificationItem]:
    rows = db.execute(
        select(VerificationQueue)
        .where(VerificationQueue.status == QueueStatus(status))
        .options(
            # Feature 5 — the drawer reads the PR row and its commits for
            # every item; selectinload keeps the listing at 2 queries instead
            # of one lazy load per row.
            selectinload(VerificationQueue.pr).selectinload(PullRequest.commits),
        )
        .order_by(VerificationQueue.created_at.desc())
        .limit(200)
    ).scalars()

    out = []
    for item in rows:
        pr = item.pr
        # Feature 5 — inline PR evidence for the "Inspect Evidence" drawer.
        # Everything below comes from rows sync already persists (PR row,
        # commits, changed_files, flags): listing the queue makes ZERO extra
        # GitHub API calls (unauthenticated budget is 60 req/hr).
        commits = [
            CommitEvidence(
                sha=c.commit_sha,
                message=c.message,
                author_login=c.author_login,
                # Model column is `committed_at`; the drawer calls it what the
                # GitHub UI calls it.
                authored_at=c.committed_at,
            )
            for c in (pr.commits if pr else [])
        ]
        out.append(
            VerificationItem(
                id=item.id,
                kind=item.kind.value,
                payload=item.payload,
                detail=item.detail,
                status=item.status.value,
                created_at=item.created_at,
                pr_number=pr.pr_number if pr else None,
                pr_title=pr.title if pr else None,
                author_login=pr.author_login if pr else None,
                # Feature 1 — sanity flags live on the PR row (NULL = never
                # evaluated, [] = clean, [...] = flagged).
                flags=list(pr.flags or []) if pr else [],
                changed_files=list(pr.changed_files or []) if pr else [],
                # Feature 5 — evidence drawer fields.
                pr_body=pr.body if pr else None,
                pr_html_url=pr.html_url if pr else None,
                merged=bool(pr.merged) if pr else False,
                merged_at=pr.merged_at if pr else None,
                merged_by=pr.merged_by if pr else None,
                commits=commits,
            )
        )
    return out


@router.post("/verification/{queue_id}/resolve")
def resolve_verification(
    queue_id: int,
    payload: ResolveRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    from ..sync_service import resolve_verification

    reason = payload.effective_reason()

    # Feature 5 — an explicit rejection must say WHY. Blank reason => 400.
    # A missing `reason` field entirely is a schema problem => 422.
    if payload.action == "reject":
        if payload.reason is None and payload.resolution_note is None:
            raise HTTPException(status_code=422, detail="reason required for reject")
        if not reason:
            raise HTTPException(
                status_code=400,
                detail="A non-blank rejection reason is required",
            )
    elif payload.reason is None and payload.resolution_note is None:
        # Historical contract of dismiss/add_task: the reason field existed
        # and was required (422 when absent).
        raise HTTPException(status_code=422, detail="reason required")

    try:
        resolve_verification(
            db,
            queue_id=queue_id,
            action=payload.action,
            task_id=payload.task_id,
            actor_id=user.id,
            actor_email=user.email,
            reason=reason,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    SyncService(db).recompute_projection()
    return {"ok": True}


# -- weekly leaders (spec Part 3.4) ---------------------------------------


@router.post("/leaders", summary="Assign weekly leader (random or manual)")
def assign_leader(
    payload: LeaderAssignRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    cohort = _active_cohort(db)
    week = db.execute(
        select(Week).where(Week.cohort_id == cohort.id, Week.week_number == payload.week_number)
    ).scalar_one_or_none()
    if week is None:
        raise HTTPException(status_code=404, detail="Week not found")

    try:
        kind = LeaderRoleKind(payload.role_kind)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid role_kind")

    student_id = payload.student_id
    source = LeaderAssignSource.admin if student_id else LeaderAssignSource.random

    if student_id is None:
        # Random selection: students with no assignment for this week/role,
        # falling back to everyone if all have served.
        assigned = select(WeeklyLeader.student_id).where(
            WeeklyLeader.week_id == week.id, WeeklyLeader.role_kind == kind
        )
        candidates = list(
            db.execute(
                select(Student).where(
                    Student.cohort_id == cohort.id,
                    Student.enrollment_status == "enrolled",
                    Student.id.not_in(assigned),
                )
            ).scalars()
        )
        if not candidates:
            candidates = list(
                db.execute(
                    select(Student).where(
                        Student.cohort_id == cohort.id,
                        Student.enrollment_status == "enrolled",
                    )
                ).scalars()
            )
        if not candidates:
            raise HTTPException(status_code=400, detail="No students available")
        student = random.choice(candidates)
        student_id = student.id
    else:
        student = db.get(Student, student_id)
        if student is None or student.cohort_id != cohort.id:
            raise HTTPException(status_code=404, detail="Student not found")

    # Replace any existing assignment of this kind for the week (admin override).
    existing = db.execute(
        select(WeeklyLeader).where(
            WeeklyLeader.week_id == week.id, WeeklyLeader.role_kind == kind
        )
    ).scalars()
    before = [
        {"student_id": e.student_id, "source": e.assign_source.value} for e in existing
    ]
    for e in existing:
        db.delete(e)
    db.flush()

    db.add(
        WeeklyLeader(
            cohort_id=cohort.id,
            week_id=week.id,
            student_id=student_id,
            role_kind=kind,
            assign_source=source,
            assigned_by=user.id,
            notes=payload.notes or None,
        )
    )
    _audit(db, user, "leader.assign", "weekly_leaders", week.id,
           before=before, after={"student_id": student_id, "role_kind": kind.value,
                                 "source": source.value})
    db.commit()

    return {
        "ok": True,
        "week_number": payload.week_number,
        "role_kind": kind.value,
        "student_id": student_id,
        "roll_no": student.roll_no,
        "full_name": student.full_name,
        "source": source.value,
    }


@router.get("/leaders")
def list_leaders(user: User = Depends(_require_admin), db: Session = Depends(get_db)) -> dict:
    cohort = _active_cohort(db)
    rows = db.execute(
        select(WeeklyLeader, Week, Student)
        .join(Week, Week.id == WeeklyLeader.week_id)
        .join(Student, Student.id == WeeklyLeader.student_id)
        .where(WeeklyLeader.cohort_id == cohort.id)
        .order_by(Week.week_number, WeeklyLeader.role_kind)
    ).all()
    return {
        "assignments": [
            {
                "week_number": w.week_number,
                "role_kind": l.role_kind.value,
                "student_id": s.id,
                "roll_no": s.roll_no,
                "full_name": s.full_name,
                "source": l.assign_source.value,
                "assigned_at": l.assigned_at.isoformat(),
                "notes": l.notes,
            }
            for l, w, s in rows
        ]
    }


# -- manual corrections (spec Parts 5.2, 9.10) -----------------------------


@router.post("/corrections")
def correct_task(
    payload: CorrectionRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    student = db.get(Student, payload.student_id)
    task = db.get(Task, payload.task_id)
    if student is None or task is None:
        raise HTTPException(status_code=404, detail="Student or task not found")

    existing = db.execute(
        select(TaskCompletion).where(
            TaskCompletion.student_id == student.id, TaskCompletion.task_id == task.id
        )
    ).scalar_one_or_none()

    before = {"completed": existing is not None}

    if payload.action == "add":
        if existing is None:
            db.add(TaskCompletion(student_id=student.id, task_id=task.id, source="manual"))  # type: ignore[arg-type]
    elif payload.action == "remove":
        if existing is not None:
            db.delete(existing)
    else:
        raise HTTPException(status_code=400, detail="action must be add or remove")

    db.add(
        ManualTaskCorrection(
            student_id=student.id,
            new_task_id=task.id if payload.action == "add" else None,
            old_task_id=task.id if payload.action == "remove" else None,
            action=payload.action,
            reason=payload.reason,
            actor_id=user.id,
        )
    )
    _audit(db, user, f"correction.{payload.action}", "task_completions", task.id,
           before=before, after={"student": student.roll_no, "task": task.task_id,
                                 "reason": payload.reason})
    db.commit()

    SyncService(db).recompute_projection()
    return {"ok": True}


# -- reports (spec Part 10) -----------------------------------------------


# -- week deadlines (Feature 2 — advisory punctuality) ---------------------


@router.get("/weeks", response_model=list[WeekSummary], summary="Weeks with deadlines")
def list_weeks(
    user: User = Depends(_require_lead_or_admin),
    db: Session = Depends(get_db),
) -> list[WeekSummary]:
    """Every curriculum week with its advisory due_date (NULL = none set)."""
    cohort = _active_cohort(db)
    weeks = db.execute(
        select(Week).where(Week.cohort_id == cohort.id).order_by(Week.week_number)
    ).scalars()
    return [
        WeekSummary(week_number=w.week_number, title=w.title, due_date=w.due_date)
        for w in weeks
    ]


@router.put("/weeks/{week_number}/deadline", response_model=WeekSummary,
            summary="Set or clear a week deadline (audited)")
def set_week_deadline(
    week_number: int,
    payload: WeekDeadlineRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> WeekSummary:
    """Advisory deadline only — never touches EXP, credit or streaks."""
    cohort = _active_cohort(db)
    week = db.execute(
        select(Week).where(Week.cohort_id == cohort.id, Week.week_number == week_number)
    ).scalar_one_or_none()
    if week is None:
        raise HTTPException(status_code=404, detail="Week not found")

    # datetime-local submits a naive string; pin it to UTC so the stored
    # boundary matches what the UI displays via format.ts (UTC).
    due = payload.due_date
    if due is not None and due.tzinfo is None:
        due = due.replace(tzinfo=timezone.utc)

    before = {"due_date": week.due_date}
    week.due_date = due
    _audit(
        db, user, "week.deadline.update", "weeks", week.id,
        before=before, after={"due_date": due},
    )
    db.commit()

    return WeekSummary(week_number=week.week_number, title=week.title, due_date=week.due_date)


@router.get("/reports/weekly/{week_number}", response_model=WeeklyReport)
def weekly_report(
    week_number: int,
    user: User = Depends(_require_lead_or_admin),
    db: Session = Depends(get_db),
) -> WeeklyReport:
    cohort = _active_cohort(db)
    week = db.execute(
        select(Week).where(Week.cohort_id == cohort.id, Week.week_number == week_number)
    ).scalar_one_or_none()
    if week is None:
        raise HTTPException(status_code=404, detail="Week not found")

    students = list(
        db.execute(
            select(Student).where(
                Student.cohort_id == cohort.id, Student.enrollment_status == "enrolled"
            )
        ).scalars()
    )
    # Natural roll order (DE1, DE2, … DE20) for readable reports/PDFs.
    students.sort(
        key=lambda s: (
            int(s.roll_no[2:]) if s.roll_no[2:].isdigit() else 10**6,
            s.roll_no,
        )
    )
    week_task_rows = list(
        db.execute(
            select(Task.id, Task.task_id)
            .where(Task.week_id == week.id)
            .order_by(Task.sort_order, Task.id)
        ).all()
    )
    week_task_ids = [int(task_pk) for task_pk, _ in week_task_rows]
    week_tasks = len(week_task_ids)

    # One query for the whole week: completions per student, so weekly
    # counts and pending-ID lists never fan out into N+1 lookups.
    week_completions: dict[int, set[int]] = {}
    if week_task_ids:
        for sid, task_pk in db.execute(
            select(TaskCompletion.student_id, TaskCompletion.task_id).where(
                TaskCompletion.task_id.in_(week_task_ids)
            )
        ).all():
            week_completions.setdefault(int(sid), set()).add(int(task_pk))

    # Cumulative view for the PDF export: every task in Weeks 1..N, plus one
    # completion query for those tasks. Still two queries total, never N+1.
    cumulative_task_rows = list(
        db.execute(
            select(Task.id, Task.task_id)
            .join(Week, Week.id == Task.week_id)
            .where(Week.cohort_id == cohort.id, Week.week_number <= week_number)
            .order_by(Week.week_number, Task.sort_order, Task.id)
        ).all()
    )
    cumulative_task_ids = [int(task_pk) for task_pk, _ in cumulative_task_rows]
    cumulative_completions: dict[int, set[int]] = {}
    if cumulative_task_ids:
        for sid, task_pk in db.execute(
            select(TaskCompletion.student_id, TaskCompletion.task_id).where(
                TaskCompletion.task_id.in_(cumulative_task_ids)
            )
        ).all():
            cumulative_completions.setdefault(int(sid), set()).add(int(task_pk))

    # Feature 2 — punctuality of this week's completions: ONE query for every
    # completion in the week, bucketed in Python. With no deadline set every
    # completion classifies as no_deadline, so both counts stay 0 (advisory:
    # this never feeds EXP or the streak).
    punctuality: dict[int, list[int]] = {}
    for sid, verified_at in db.execute(
        select(TaskCompletion.student_id, TaskCompletion.verified_at)
        .join(Task, Task.id == TaskCompletion.task_id)
        .where(Task.week_id == week.id)
    ).all():
        label = classify_timeliness(verified_at, week.due_date)
        counts = punctuality.setdefault(int(sid), [0, 0])
        if label == "on_time":
            counts[0] += 1
        elif label == "late":
            counts[1] += 1

    # Feature 3 — inactivity radar (same pure-DB helper as /admin/students).
    last_map = last_activity_map(db)
    now = datetime.now(timezone.utc)

    total_completed_records = 0
    students_with_task = 0
    rows: list[StudentReportRow] = []

    curriculum_total = db.execute(
        select(func.count(Task.id)).where(Task.cohort_id == cohort.id)
    ).scalar_one()

    for s in students:
        completed_ids = week_completions.get(int(s.id), set())
        done = len(completed_ids)
        total_completed_records += done
        if done:
            students_with_task += 1
        pending_ids = [
            task_code
            for task_pk, task_code in week_task_rows
            if int(task_pk) not in completed_ids
        ]

        cumulative_done_ids = cumulative_completions.get(int(s.id), set())
        cumulative_done = len(cumulative_done_ids)
        cumulative_pending_ids = [
            task_code
            for task_pk, task_code in cumulative_task_rows
            if int(task_pk) not in cumulative_done_ids
        ]

        on_time_n, late_n = punctuality.get(int(s.id), [0, 0])
        rows.append(
            StudentReportRow(
                roll_no=s.roll_no,
                full_name=s.full_name,
                total_tasks=curriculum_total,
                completed_tasks=s.completed_task_count,
                remaining_tasks=max(curriculum_total - s.completed_task_count, 0),
                completion_percent=round(
                    (s.completed_task_count / curriculum_total * 100) if curriculum_total else 0, 1
                ),
                merged_pr_count=s.merged_pr_count,
                exp_earned=s.exp_total,
                on_time_count=on_time_n,
                late_count=late_n,
                discord_username=s.discord_username,
                week_total_tasks=week_tasks,
                week_completed_tasks=done,
                week_pending_tasks=max(week_tasks - done, 0),
                pending_task_ids=pending_ids,
                cumulative_total_tasks=len(cumulative_task_ids),
                cumulative_completed_tasks=cumulative_done,
                cumulative_pending_tasks=max(len(cumulative_task_ids) - cumulative_done, 0),
                cumulative_pending_task_ids=cumulative_pending_ids,
                **activity_for_student(s.github_username, last_map.get(s.id), now),
            )
        )

    total_pending = (len(students) * week_tasks) - total_completed_records
    overall = db.execute(
        select(func.count(TaskCompletion.id)).join(
            Student, Student.id == TaskCompletion.student_id
        ).where(Student.cohort_id == cohort.id)
    ).scalar_one()

    return WeeklyReport(
        cohort=cohort.name,
        week_number=week_number,
        week_title=week.title,
        total_students=len(students),
        total_available_tasks=week_tasks,
        students_with_at_least_one_task=students_with_task,
        total_completed_records=total_completed_records,
        total_pending_records=max(total_pending, 0),
        overall_completion_percent=round(
            (overall / (curriculum_total * len(students)) * 100)
            if curriculum_total and len(students) else 0, 1
        ),
        total_merged_prs=sum(s.merged_pr_count for s in students),
        total_exp=sum(s.exp_total for s in students),
        due_date=week.due_date,
        rows=rows,
    )


@router.get("/reports/weekly/{week_number}/csv")
def weekly_report_csv(
    week_number: int,
    user: User = Depends(_require_lead_or_admin),
    db: Session = Depends(get_db),
) -> Response:  # type: ignore[valid-type]
    from fastapi.responses import Response as FastResponse

    report = weekly_report(week_number, user, db)
    lines = [
        "Roll No,Name,Total Tasks,Completed,Remaining,Completion %,"
        "Merged PRs,EXP,On-Time,Late,Activity,Days Idle"
    ]
    for r in report.rows:
        lines.append(
            f"{r.roll_no},{r.full_name},{r.total_tasks},{r.completed_tasks},"
            f"{r.remaining_tasks},{r.completion_percent},{r.merged_pr_count},"
            f"{r.exp_earned},{r.on_time_count},{r.late_count},"
            f"{r.activity_status},{'' if r.days_since_last_activity is None else r.days_since_last_activity}"
        )
    csv = "\n".join(lines)
    return FastResponse(
        content=csv,
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="de-sprint-1-week{week_number}-report.csv"'
        },
    )


# -- filtered weekly PDF export (landscape A4, Excel-style grid) ------------

_REPORT_FILTERS: dict[str, str] = {
    "all": "All Students",
    "pending": "Students with Pending Tasks",
    "completed_all": "Students Who Completed All Tasks",
    "none_completed": "Students Who Haven't Completed Any Task",
    # Backwards-compatible alias kept for older links/tests.
    "completed_any": "Students Having Completed Any Task",
}

_REPORT_SCOPES = ("this_week", "cumulative")

# Defaults from the spec: `pending`/`completed_all` inspect Week N, while
# `none_completed` means "hasn't completed anything in Weeks 1..N".
_DEFAULT_SCOPE: dict[str, str] = {
    "all": "this_week",
    "pending": "this_week",
    "completed_all": "this_week",
    "none_completed": "cumulative",
    "completed_any": "this_week",
}


def _scoped_counts(
    row: StudentReportRow, scope: str
) -> tuple[int, int, int, list[str]]:
    """Return (total, completed, pending, pending_ids) for the chosen scope."""
    if scope == "cumulative":
        return (
            row.cumulative_total_tasks,
            row.cumulative_completed_tasks,
            row.cumulative_pending_tasks,
            row.cumulative_pending_task_ids,
        )
    return (
        row.week_total_tasks,
        row.week_completed_tasks,
        row.week_pending_tasks,
        row.pending_task_ids,
    )


def _scoped_completion_percent(row: StudentReportRow, scope: str) -> float:
    total, completed, _, _ = _scoped_counts(row, scope)
    if total <= 0:
        return 0.0
    return round(completed / total * 100, 1)


def _filter_report_rows(
    rows: list[StudentReportRow], report_filter: str, scope: str
) -> list[StudentReportRow]:
    """Apply one export filter using the selected week / cumulative counts."""
    if report_filter == "pending":
        return [r for r in rows if _scoped_counts(r, scope)[2] > 0]
    if report_filter == "completed_all":
        return [
            r
            for r in rows
            if _scoped_counts(r, scope)[0] > 0
            and _scoped_counts(r, scope)[2] == 0
        ]
    if report_filter == "none_completed":
        return [r for r in rows if _scoped_counts(r, scope)[1] == 0]
    if report_filter == "completed_any":
        return [r for r in rows if _scoped_counts(r, scope)[1] > 0]
    return list(rows)


def _scope_label(scope: str, week_number: int) -> str:
    if scope == "cumulative":
        return f"Weeks 1–{week_number} (Cumulative)"
    return f"Week {week_number} only"


def _build_weekly_pdf(
    report: WeeklyReport, report_filter: str, scope: str = "this_week"
) -> bytes:
    """Render the filtered weekly report as a professional landscape PDF.

    Pure-Python via ReportLab — no browser, no OS font/Excel dependency.
    ``scope == "cumulative"`` covers every task in Weeks 1..N in the table
    columns, KPIs and title.
    """
    from io import BytesIO
    from xml.sax.saxutils import escape

    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_RIGHT
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    rows = _filter_report_rows(report.rows, report_filter, scope)
    generated = datetime.now(timezone.utc).strftime("%d %b %Y, %H:%M UTC")
    week_title = report.week_title or f"Week {report.week_number}"
    scope_label = _scope_label(scope, report.week_number)
    filter_label = _REPORT_FILTERS[report_filter]

    ink = colors.HexColor("#1a1714")
    header_bg = colors.HexColor("#1F3864")
    grid = colors.HexColor("#B7BFCC")
    stripe = colors.HexColor("#F2F5FA")
    muted = colors.HexColor("#5B6472")
    green = colors.HexColor("#0f7a55")
    amber = colors.HexColor("#9a6a00")

    title_style = ParagraphStyle(
        "title", fontName="Helvetica-Bold", fontSize=18, leading=21, textColor=ink
    )
    sub_style = ParagraphStyle(
        "sub", fontName="Helvetica", fontSize=8.6, leading=11, textColor=muted
    )
    kpi_label = ParagraphStyle(
        "kpiLabel", fontName="Helvetica-Bold", fontSize=6.8, leading=8.4, textColor=muted
    )
    kpi_value = ParagraphStyle(
        "kpiValue", fontName="Helvetica-Bold", fontSize=14.5, leading=16.5, textColor=ink
    )
    th = ParagraphStyle(
        "th", fontName="Helvetica-Bold", fontSize=7, leading=8.4, textColor=colors.white
    )
    td = ParagraphStyle("td", fontName="Helvetica", fontSize=7, leading=8.6, textColor=ink)
    td_bold = ParagraphStyle("tdBold", parent=td, fontName="Helvetica-Bold")
    td_center = ParagraphStyle("tdCenter", parent=td, alignment=TA_CENTER)
    td_right = ParagraphStyle("tdRight", parent=td, alignment=TA_RIGHT)
    status_done = ParagraphStyle("statusDone", parent=td_center, textColor=green)
    status_progress = ParagraphStyle("statusProgress", parent=td_center, textColor=amber)
    status_none = ParagraphStyle("statusNone", parent=td_center, textColor=muted)

    def cell(value: str, style: ParagraphStyle = td) -> Paragraph:
        return Paragraph(escape(value), style)

    completed_all = sum(
        1
        for r in rows
        if _scoped_counts(r, scope)[0] > 0 and _scoped_counts(r, scope)[2] == 0
    )
    pending_rows = sum(1 for r in rows if _scoped_counts(r, scope)[2] > 0)
    avg_pct = (
        round(sum(_scoped_completion_percent(r, scope) for r in rows) / len(rows), 1)
        if rows
        else 0.0
    )

    kpi_data = [
        [
            Paragraph("STUDENTS SHOWN", kpi_label),
            Paragraph("COMPLETED ALL", kpi_label),
            Paragraph("PENDING", kpi_label),
            Paragraph("AVG COMPLETION %", kpi_label),
        ],
        [
            Paragraph(str(len(rows)), kpi_value),
            Paragraph(str(completed_all), kpi_value),
            Paragraph(str(pending_rows), kpi_value),
            Paragraph(f"{avg_pct:.1f}%", kpi_value),
        ],
    ]
    usable_width = landscape(A4)[0] - 28 * mm
    kpi_table = Table(kpi_data, colWidths=[usable_width / 4] * 4)
    kpi_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.white),
                ("BOX", (0, 0), (-1, -1), 0.7, grid),
                ("INNERGRID", (0, 0), (-1, -1), 0.45, grid),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )

    header = [
        "#",
        "Roll No",
        "Student Name",
        "Discord Username",
        "Done / Total",
        "Pending",
        "Completion %",
        "Status",
        "Pending Tasks (Asked)",
        "EXP",
    ]
    table_data: list[list[Paragraph]] = [[cell(h, th) for h in header]]
    for index, row in enumerate(rows, start=1):
        total, completed, pending, pending_ids = _scoped_counts(row, scope)
        pct = _scoped_completion_percent(row, scope)
        if total > 0 and pending == 0:
            status_cell = Paragraph("Completed", status_done)
        elif completed > 0:
            status_cell = Paragraph("In progress", status_progress)
        else:
            status_cell = Paragraph("Not started", status_none)
        table_data.append(
            [
                cell(str(index), td_center),
                cell(row.roll_no, td_bold),
                cell(row.full_name),
                cell(row.discord_username or "—"),
                cell(f"{completed} / {total}", td_center),
                cell(str(pending), td_center),
                cell(f"{pct:.1f}%", td_center),
                status_cell,
                cell(", ".join(pending_ids) if pending_ids else "None"),
                cell(str(row.exp_earned), td_right),
            ]
        )

    col_widths = [22, 44, 84, 86, 46, 42, 50, 54, 294, 34]
    empty_row = len(table_data) == 1
    if empty_row:
        table_data.append([cell("No students match this filter.")] + [cell("")] * 9)

    main_table = Table(table_data, colWidths=col_widths, repeatRows=1)
    style_commands = [
        ("BACKGROUND", (0, 0), (-1, 0), header_bg),
        ("GRID", (0, 0), (-1, -1), 0.45, grid),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3.5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3.5),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, stripe]),
    ]
    if empty_row:
        style_commands.append(("SPAN", (0, 1), (-1, 1)))
    main_table.setStyle(TableStyle(style_commands))

    def footer(canvas, doc) -> None:
        canvas.saveState()
        canvas.setStrokeColor(grid)
        canvas.setLineWidth(0.5)
        canvas.line(doc.leftMargin, 20, landscape(A4)[0] - doc.rightMargin, 20)
        canvas.setFont("Helvetica", 6.8)
        canvas.setFillColor(muted)
        canvas.drawString(
            doc.leftMargin,
            13,
            f"DOTSET · Week {report.week_number} · {filter_label} · {scope_label}",
        )
        canvas.drawRightString(
            landscape(A4)[0] - doc.rightMargin, 13, f"Page {doc.page}"
        )
        canvas.restoreState()

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=landscape(A4),
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=12 * mm,
        bottomMargin=16 * mm,
        title=(
            f"DOTSET Week {report.week_number} — {filter_label} — {scope_label}"
        ),
        author="DOTSET",
        pageCompression=0,
    )
    story = [
        Paragraph(
            f"DOTSET — Week {report.week_number}: {escape(week_title)}", title_style
        ),
        Spacer(1, 3),
        Paragraph(
            f"{filter_label} · {scope_label} · Generated {generated}", sub_style
        ),
        Spacer(1, 8),
        kpi_table,
        Spacer(1, 10),
        main_table,
    ]
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buffer.getvalue()


@router.get(
    "/reports/weekly/{week_number}/pdf",
    summary="Filtered weekly report as a landscape PDF",
)
def weekly_report_pdf(
    week_number: int,
    report_filter: str = Query("all", alias="filter"),
    scope: str | None = Query(None),
    user: User = Depends(_require_lead_or_admin),
    db: Session = Depends(get_db),
):
    """Download the week's report as an Excel-style PDF for one filter.

    ``scope=this_week`` inspects only Week N; ``scope=cumulative`` inspects
    every task in Weeks 1..N. Omitting ``scope`` uses the spec default:
    ``this_week`` for ``pending``/``completed_all``/``all`` and
    ``cumulative`` for ``none_completed``.
    """
    from fastapi.responses import Response as FastResponse

    if report_filter not in _REPORT_FILTERS:
        raise HTTPException(
            status_code=400,
            detail="filter must be one of: " + ", ".join(_REPORT_FILTERS),
        )

    resolved_scope = (scope or _DEFAULT_SCOPE[report_filter]).strip()
    if resolved_scope not in _REPORT_SCOPES:
        raise HTTPException(
            status_code=400,
            detail="scope must be one of: " + ", ".join(_REPORT_SCOPES),
        )

    report = weekly_report(week_number, user, db)
    pdf = _build_weekly_pdf(report, report_filter, resolved_scope)
    return FastResponse(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": (
                f'attachment; filename="dotset-week-{week_number}-'
                f'{report_filter}-{resolved_scope}.pdf"'
            )
        },
    )


# -- Feature 6: weekly snapshot freeze + random spot-check sampling ---------
#
# Both flows are AUDIT-ONLY: freezing standings and sampling PRs for a
# code-quality read never touch EXP, task credit, streaks or deadlines.


def _snapshot_out(db: Session, snapshot: WeeklySnapshot, week_number: int) -> WeeklySnapshotResponse:
    actor = db.get(User, snapshot.frozen_by)
    return WeeklySnapshotResponse(
        week_number=week_number,
        frozen_at=snapshot.frozen_at,
        frozen_by=actor.email if actor else None,
        rows=WeeklyReport(**snapshot.rows_json),
    )


def _week_or_404(db: Session, cohort: Cohort, week_number: int) -> Week:
    week = db.execute(
        select(Week).where(Week.cohort_id == cohort.id, Week.week_number == week_number)
    ).scalar_one_or_none()
    if week is None:
        raise HTTPException(status_code=404, detail="Week not found")
    return week


@router.post(
    "/reports/weekly/{week_number}/freeze",
    response_model=WeeklySnapshotResponse,
    summary="Freeze the week's standings (immutable, audited)",
)
def freeze_week_report(
    week_number: int,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> WeeklySnapshotResponse:
    """Snapshot the week's report so later activity can never rewrite it.

    409 when the week is already frozen — the UNIQUE(cohort_id, week_id)
    constraint is the real guard; the pre-check just answers cleanly.
    """
    cohort = _active_cohort(db)
    week = _week_or_404(db, cohort, week_number)

    if (
        db.execute(
            select(WeeklySnapshot).where(
                WeeklySnapshot.cohort_id == cohort.id, WeeklySnapshot.week_id == week.id
            )
        ).scalar_one_or_none()
        is not None
    ):
        raise HTTPException(status_code=409, detail="Week is already frozen")

    report = weekly_report(week_number, user, db)
    snapshot = WeeklySnapshot(
        cohort_id=cohort.id,
        week_id=week.id,
        rows_json=report.model_dump(mode="json"),
        frozen_by=user.id,
    )
    db.add(snapshot)
    try:
        db.flush()  # assigns id + frozen_at; UNIQUE backstop against a racing freeze
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Week is already frozen")

    _audit(
        db, user, "snapshot.freeze", "weekly_snapshots", snapshot.id,
        after={"week_number": week_number, "frozen_at": snapshot.frozen_at},
    )
    db.commit()
    return _snapshot_out(db, snapshot, week_number)


@router.get(
    "/reports/weekly/{week_number}/snapshot",
    response_model=WeeklySnapshotResponse | None,
    summary="Frozen standings for a week (null when not frozen)",
)
def weekly_snapshot(
    week_number: int,
    user: User = Depends(_require_lead_or_admin),
    db: Session = Depends(get_db),
) -> WeeklySnapshotResponse | None:
    cohort = _active_cohort(db)
    week = _week_or_404(db, cohort, week_number)
    snapshot = db.execute(
        select(WeeklySnapshot).where(
            WeeklySnapshot.cohort_id == cohort.id, WeeklySnapshot.week_id == week.id
        )
    ).scalar_one_or_none()
    if snapshot is None:
        return None
    return _snapshot_out(db, snapshot, week_number)


def _spot_check_out(sc: SpotCheck) -> SpotCheckItem:
    pr = sc.pr
    stu = sc.student
    return SpotCheckItem(
        id=sc.id,
        week_number=sc.week_number,
        pr_number=pr.pr_number if pr else 0,
        pr_title=pr.title if pr else None,
        html_url=pr.html_url if pr else None,
        student_roll=stu.roll_no if stu else None,
        student_name=stu.full_name if stu else None,
        status=sc.status.value,
        notes=sc.notes,
        sampled_at=sc.sampled_at,
        reviewed_at=sc.reviewed_at,
    )


@router.post(
    "/spot-checks/sample",
    summary="Draw random merged PRs for code-quality review (audited)",
)
def sample_spot_checks(
    payload: SpotCheckSampleRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    """Create up to ``count`` (clamped 1..10) pending spot-checks.

    Only merged PRs that were never sampled before are eligible (the
    UNIQUE(cohort_id, pr_id) constraint is the backstop), and the draw
    prefers PRs by mapped students — unmapped authors only top up when the
    mapped pool runs dry.
    """
    cohort = _active_cohort(db)
    week = _week_or_404(db, cohort, payload.week_number)
    count = max(1, min(payload.count, 10))

    already_sampled = select(SpotCheck.pr_id).where(SpotCheck.cohort_id == cohort.id)
    pool = list(
        db.execute(
            select(PullRequest)
            .where(PullRequest.merged.is_(True), ~PullRequest.id.in_(already_sampled))
            .order_by(PullRequest.id)
        ).scalars()
    )
    mapped = [pr for pr in pool if pr.student_id is not None]
    unmapped = [pr for pr in pool if pr.student_id is None]

    chosen = random.sample(mapped, k=min(count, len(mapped)))
    shortfall = count - len(chosen)
    if shortfall > 0 and unmapped:
        chosen += random.sample(unmapped, k=min(shortfall, len(unmapped)))

    added: list[SpotCheck] = []
    for pr in chosen:
        item = SpotCheck(
            cohort_id=cohort.id,
            week_number=week.week_number,
            pr_id=pr.id,
            student_id=pr.student_id,
            sampled_by=user.id,
        )
        db.add(item)
        added.append(item)
    try:
        db.flush()
    except IntegrityError:  # two concurrent samples drew the same PR
        db.rollback()
        raise HTTPException(status_code=409, detail="Spot-check pool changed — retry the sample")

    _audit(
        db, user, "spot_check.sample", "spot_checks", None,
        after={
            "week_number": week.week_number,
            "count": len(added),
            "pr_numbers": [pr.pr_number for pr in chosen],
        },
    )
    db.commit()

    ids = [item.id for item in added]
    rows = (
        {
            sc.id: sc
            for sc in db.execute(
                select(SpotCheck)
                .where(SpotCheck.id.in_(ids))
                .options(selectinload(SpotCheck.pr), selectinload(SpotCheck.student))
            ).scalars()
        }
        if ids
        else {}
    )
    return {"items": [_spot_check_out(rows[i]) for i in ids]}


@router.get("/spot-checks", summary="List sampled PRs (optional week/status filter)")
def list_spot_checks(
    week_number: int | None = None,
    status: SpotCheckStatus | None = None,
    user: User = Depends(_require_lead_or_admin),
    db: Session = Depends(get_db),
) -> dict:
    cohort = _active_cohort(db)
    stmt = (
        select(SpotCheck)
        .where(SpotCheck.cohort_id == cohort.id)
        .options(selectinload(SpotCheck.pr), selectinload(SpotCheck.student))
        .order_by(SpotCheck.sampled_at.desc(), SpotCheck.id.desc())
    )
    if week_number is not None:
        stmt = stmt.where(SpotCheck.week_number == week_number)
    if status is not None:
        stmt = stmt.where(SpotCheck.status == status)
    return {"items": [_spot_check_out(sc) for sc in db.execute(stmt).scalars()]}


@router.post(
    "/spot-checks/{spot_check_id}/review",
    response_model=SpotCheckItem,
    summary="Pass or flag a sampled PR (audited)",
)
def review_spot_check(
    spot_check_id: int,
    payload: SpotCheckReviewRequest,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> SpotCheckItem:
    """Record the invigilator's verdict.

    ``flagged`` requires a non-blank note (400 otherwise — a flag without a
    reason is useless to the next reviewer); ``passed`` notes are optional.
    """
    sc = db.get(SpotCheck, spot_check_id)
    if sc is None:
        raise HTTPException(status_code=404, detail="Spot-check not found")

    notes = (payload.notes or "").strip() or None
    if payload.status == "flagged" and notes is None:
        raise HTTPException(status_code=400, detail="A non-blank note is required when flagging")

    pr, stu = sc.pr, sc.student
    before = {"status": sc.status.value, "notes": sc.notes}
    sc.status = SpotCheckStatus(payload.status)
    sc.notes = notes
    sc.reviewed_by = user.id
    sc.reviewed_at = utcnow()
    _audit(
        db, user, "spot_check.review", "spot_checks", sc.id,
        before=before,
        after={
            "status": payload.status,
            "notes": notes,
            "pr_number": pr.pr_number if pr else None,
            "student_roll": stu.roll_no if stu else None,
        },
    )
    db.commit()
    return _spot_check_out(sc)


# -- audit log -------------------------------------------------------------


@router.get("/audit")
def audit_log(
    limit: int = 100,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    rows = db.execute(
        select(AuditLog).order_by(AuditLog.created_at.desc()).limit(min(limit, 500))
    ).scalars()
    return {
        "entries": [
            {
                "id": r.id,
                "actor": r.actor_email,
                "action": r.action,
                "entity": r.entity,
                "entity_id": r.entity_id,
                "before": r.before_json,
                "after": r.after_json,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
    }


# -- users -----------------------------------------------------------------


@router.post("/users")
def create_user(
    payload: dict,
    user: User = Depends(_require_admin),
    db: Session = Depends(get_db),
) -> dict:
    """Controlled administrator account provisioning (spec Part 13)."""
    email = (payload.get("email") or "").strip().lower()
    password = payload.get("password") or ""
    role = payload.get("role", "student")

    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Valid email required")
    if len(password) < 10:
        raise HTTPException(status_code=400, detail="Password must be at least 10 characters")
    try:
        parsed_role = UserRole(role)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid role")

    if db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Email already exists")

    new_user = User(
        email=email,
        password_hash=hash_password(password),
        role=parsed_role,
        display_name=payload.get("display_name"),
    )
    db.add(new_user)
    _audit(db, user, "user.create", "users", None, after={"email": email, "role": role})
    db.commit()
    return {"ok": True, "id": new_user.id, "email": email, "role": role}
