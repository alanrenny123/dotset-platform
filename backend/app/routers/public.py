"""Public API routes — no authentication required."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..compliance import compliance_map, metrics_for
from ..punctuality import classify_timeliness
from ..models import (
    Cohort,
    CohortStatus,
    ExpTransaction,
    LeaderRoleKind,
    PullRequest,
    QueueStatus,
    Student,
    SyncState,
    SynchronizationLog,
    Task,
    TaskCompletion,
    TaskGroup,
    VerificationQueue,
    Week,
    WeeklyLeader,
)
from ..schemas import (
    ActivityResponse,
    CohortOut,
    CurriculumResponse,
    GroupOut,
    LeaderboardResponse,
    LeaderboardRow,
    LeaderBrief,
    PlatformSummary,
    PRHistoryItem,
    StudentListResponse,
    StudentBrief,
    StudentProfile,
    TaskOut,
    WeekOut,
    WeekProgress,
    WeekTask,
)

router = APIRouter(prefix="/api")

TIE_BREAK_RULE = (
    "Ranked by EXP (highest first). Ties are broken deterministically by "
    "earliest last merged pull request, then by roll number ascending."
)


def _active_cohort(db: Session) -> Cohort:
    cohort = db.execute(select(Cohort).where(Cohort.status == CohortStatus.active)).scalar_one_or_none()
    if cohort is None:
        raise HTTPException(status_code=503, detail="No active cohort configured.")
    return cohort


def _progress_percent(completed: int, total: int) -> float:
    return round((completed / total) * 100, 1) if total else 0.0


def _current_week(db: Session, cohort: Cohort) -> int:
    """The cohort's current active week: the highest week the cohort has
    recorded any completed work in, at least week 1 (currently week 2).

    Shared by ``get_summary``'s ``current_week`` and ``_streak_map`` so both
    endpoints always agree on where "now" is.
    """
    latest = db.execute(
        select(func.max(Week.week_number))
        .join(Task, Task.week_id == Week.id)
        .join(TaskCompletion, TaskCompletion.task_id == Task.id)
        .where(Week.cohort_id == cohort.id)
    ).scalar_one_or_none()
    return int(latest or 1)


def _streak_map(db: Session, cohort: Cohort) -> dict[int, int]:
    """{student_id: streak} — computed from the weekly ledgers, never hardcoded.

    Option 1 (Excel Guild Streak rule): consecutive completed weeks counted
    backwards from the cohort's current active week (``_current_week``).

    A week counts as *completed* for a student when it has tasks and the
    student has zero pending in it (``completed_count >= total``). Walking
    from ``current_week`` down to week 1: +1 per completed week, and stop
    (``break``) at the first incomplete week:

      * current week 2: W1 done + W2 incomplete -> 0
      * current week 2: W1 done + W2 done       -> 2
      * current week 3: W1 done + W2 incomplete + W3 done -> 1;
        once W2 catches up -> 3
    """
    current_week = _current_week(db, cohort)

    totals = dict(
        db.execute(
            select(Week.week_number, func.count(Task.id))
            .join(Task, Task.week_id == Week.id)
            .where(Week.cohort_id == cohort.id)
            .group_by(Week.week_number)
        ).all()
    )
    if not totals:
        return {}

    done: dict[int, dict[int, int]] = {}
    for sid, week_no, count in db.execute(
        select(TaskCompletion.student_id, Week.week_number, func.count(TaskCompletion.id))
        .join(Task, Task.id == TaskCompletion.task_id)
        .join(Week, Week.id == Task.week_id)
        .where(Week.cohort_id == cohort.id)
        .group_by(TaskCompletion.student_id, Week.week_number)
    ):
        done.setdefault(int(sid), {})[int(week_no)] = int(count)

    streaks: dict[int, int] = {}
    for sid, weeks in done.items():
        streak = 0
        for week_no in range(current_week, 0, -1):
            total = int(totals.get(week_no, 0))
            if total > 0 and weeks.get(week_no, 0) >= total:
                streak += 1
            else:
                break
        streaks[sid] = streak
    return streaks


# -- summary ---------------------------------------------------------------


@router.get("/summary", summary="Platform summary for the landing page")
def get_summary(db: Session = Depends(get_db)) -> PlatformSummary:
    cohort = _active_cohort(db)

    students = db.execute(
        select(func.count(Student.id)).where(
            Student.cohort_id == cohort.id, Student.enrollment_status == "enrolled"
        )
    ).scalar_one()
    task_total = db.execute(select(func.count(Task.id)).where(Task.cohort_id == cohort.id)).scalar_one()
    completed = db.execute(
        select(func.count(TaskCompletion.id))
        .join(Student, Student.id == TaskCompletion.student_id)
        .where(Student.cohort_id == cohort.id)
    ).scalar_one()
    merged_prs = db.execute(
        select(func.count(PullRequest.id)).where(
            PullRequest.repo_full_name == f"{cohort.repo_owner}/{cohort.repo_name}",
            PullRequest.merged.is_(True),
        )
    ).scalar_one()
    total_exp = db.execute(
        select(func.coalesce(func.sum(ExpTransaction.amount), 0))
        .join(Student, Student.id == ExpTransaction.student_id)
        .where(Student.cohort_id == cohort.id)
    ).scalar_one()
    pending_queue = db.execute(
        select(func.count(VerificationQueue.id)).where(
            VerificationQueue.cohort_id == cohort.id,
            VerificationQueue.status == QueueStatus.pending,
        )
    ).scalar_one()

    state = db.get(SyncState, 1)

    # "Last sync" = last *successful* pass; fall back to the most recent
    # finished run so a partial (rate-limited) backfill still shows activity.
    last_sync = state.last_success_at if state else None
    if last_sync is None:
        last_sync = db.execute(
            select(SynchronizationLog.finished_at)
            .where(SynchronizationLog.finished_at.is_not(None))
            .order_by(SynchronizationLog.finished_at.desc())
            .limit(1)
        ).scalar_one_or_none()

    # Current week: the highest week the cohort has worked on (at least 1),
    # shared with _streak_map via _current_week so summary and streaks agree.
    # Admin can override later.
    current_week = _current_week(db, cohort)

    leader = db.execute(
        select(WeeklyLeader)
        .join(Week, Week.id == WeeklyLeader.week_id)
        .where(
            WeeklyLeader.cohort_id == cohort.id,
            WeeklyLeader.role_kind == LeaderRoleKind.review_lead,
            Week.week_number == current_week,
        )
        .limit(1)
    ).scalar_one_or_none()

    leader_brief = None
    if leader is not None:
        leader_brief = LeaderBrief(
            roll_no=leader.student.roll_no,
            full_name=leader.student.full_name,
            role_kind=leader.role_kind.value,
            week_number=current_week,
        )

    # Overall completion is cohort-wide student-task records vs available slots,
    # but the headline metric is curriculum coverage (spec Part 10).
    return PlatformSummary(
        cohort_name=cohort.name,
        cohort_slug=cohort.slug,
        students=students,
        weeks=cohort.duration_weeks,
        tasks=task_total,
        completed_tasks=completed,
        completion_percent=_progress_percent(completed, task_total * max(students, 1)),
        total_merged_prs=merged_prs,
        total_exp_awarded=int(total_exp),
        open_verification_items=pending_queue,
        last_sync_at=last_sync,
        next_sync_at=state.next_run_at if state else None,
        current_week=current_week,
        current_leader=leader_brief,
    )


# -- cohorts ---------------------------------------------------------------


@router.get("/cohorts", response_model=list[CohortOut])
def list_cohorts(db: Session = Depends(get_db)) -> list[Cohort]:
    return list(db.execute(select(Cohort).order_by(Cohort.status, Cohort.slug)).scalars())


# -- students --------------------------------------------------------------


@router.get("/students", response_model=StudentListResponse)
def list_students(
    search: str | None = Query(None, min_length=1, max_length=64),
    sort: str = Query("rank", pattern="^(rank|exp|name|progress)$"),
    db: Session = Depends(get_db),
) -> StudentListResponse:
    cohort = _active_cohort(db)
    stmt = select(Student).where(
        Student.cohort_id == cohort.id, Student.enrollment_status == "enrolled"
    )

    if search:
        like = f"%{search.strip()}%"
        stmt = stmt.where(
            (Student.full_name.ilike(like))
            | (Student.roll_no.ilike(like))
            | (Student.github_username.ilike(like))
        )

    order = {
        "rank": (Student.rank.is_(None), Student.rank),
        "exp": (-Student.exp_total, Student.roll_no),
        "name": (Student.full_name,),
        "progress": (-Student.completed_task_count, Student.roll_no),
    }[sort]
    stmt = stmt.order_by(*order)

    items = list(db.execute(stmt).scalars())
    streaks = _streak_map(db, cohort)
    briefs = []
    for s in items:
        brief = StudentBrief.model_validate(s)
        brief.streak = streaks.get(s.id, 0)
        briefs.append(brief)
    return StudentListResponse(items=briefs, total=len(briefs))


@router.get("/students/{roll_no}", response_model=StudentProfile)
def get_student(roll_no: str, db: Session = Depends(get_db)) -> StudentProfile:
    cohort = _active_cohort(db)
    student = db.execute(
        select(Student).where(Student.cohort_id == cohort.id, Student.roll_no == roll_no.upper())
    ).scalar_one_or_none()
    if student is None:
        raise HTTPException(status_code=404, detail="Student not found")

    task_total = db.execute(select(func.count(Task.id)).where(Task.cohort_id == cohort.id)).scalar_one()

    completed_ids = db.execute(
        select(Task.task_id)
        .join(TaskCompletion, TaskCompletion.task_id == Task.id)
        .where(TaskCompletion.student_id == student.id)
        .order_by(Task.task_id)
    ).scalars().all()

    # Per-week done/pending ledger: ONE query returns every curriculum task of
    # the cohort with this student's completion flag — ordered by curriculum
    # (week -> group -> task) and grouped in Python below, so there is no N+1.
    # Week.due_date + TaskCompletion.verified_at ride along for the Feature 2
    # punctuality labels (advisory: EXP and the streak never read them).
    week_task_rows = db.execute(
        select(
            Week.week_number,
            Week.title,
            Week.due_date,
            Task.task_id,
            Task.name,
            TaskGroup.is_milestone,
            TaskCompletion.id.is_not(None).label("done"),
            TaskCompletion.verified_at.label("completed_at"),
        )
        .select_from(Week)
        .join(Task, Task.week_id == Week.id)
        .join(TaskGroup, TaskGroup.id == Task.group_id)
        .outerjoin(
            TaskCompletion,
            and_(
                TaskCompletion.task_id == Task.id,
                TaskCompletion.student_id == student.id,
            ),
        )
        .where(Week.cohort_id == cohort.id)
        .order_by(Week.week_number, TaskGroup.sort_order, Task.sort_order)
    ).all()

    by_week: dict[int, dict] = {}
    for number, title, due_date, task_id, name, is_milestone, done, completed_at in week_task_rows:
        bucket = by_week.setdefault(
            int(number), {"title": title, "due_date": due_date, "tasks": []}
        )
        bucket["tasks"].append(
            WeekTask(
                task_id=task_id,
                name=name,
                is_milestone=bool(is_milestone),
                completed=bool(done),
                completed_at=completed_at if done else None,
                timeliness=(
                    classify_timeliness(completed_at, due_date) if done else None
                ),
            )
        )

    week_progress: list[WeekProgress] = []
    for number in sorted(by_week):
        tasks = by_week[number]["tasks"]
        done_count = sum(1 for t in tasks if t.completed)
        total = len(tasks)
        week_progress.append(
            WeekProgress(
                week_number=number,
                title=by_week[number]["title"],
                total=total,
                completed=done_count,
                pending=total - done_count,
                percent=_progress_percent(done_count, total),
                due_date=by_week[number]["due_date"],
                on_time=sum(1 for t in tasks if t.timeliness == "on_time"),
                late=sum(1 for t in tasks if t.timeliness == "late"),
                tasks=tasks,
            )
        )

    # Weekly EXP growth (for charts)
    weekly: dict[str, int] = {}
    rows = db.execute(
        select(ExpTransaction.processed_at, ExpTransaction.amount)
        .where(ExpTransaction.student_id == student.id)
        .order_by(ExpTransaction.processed_at)
    ).all()
    for ts, amount in rows:
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        key = ts.isocalendar()[:2]
        label = f"{key[0]}-W{key[1]:02d}"
        weekly[label] = weekly.get(label, 0) + int(amount)

    # PR history with per-PR EXP and extracted tasks
    prs = db.execute(
        select(PullRequest)
        .where(PullRequest.student_id == student.id)
        .order_by(PullRequest.merged_at.desc().nullslast(), PullRequest.pr_number.desc())
        .limit(100)
    ).scalars().all()

    recent: list[PRHistoryItem] = []
    for pr in prs:
        exp_row = db.execute(
            select(ExpTransaction.amount).where(
                ExpTransaction.repo_full_name == pr.repo_full_name,
                ExpTransaction.pr_number == pr.pr_number,
            )
        ).scalar_one_or_none()
        task_rows = db.execute(
            select(Task.task_id)
            .join(TaskCompletion, TaskCompletion.task_id == Task.id)
            .where(TaskCompletion.pr_id == pr.id, TaskCompletion.student_id == student.id)
        ).scalars().all()
        recent.append(
            PRHistoryItem(
                pr_number=pr.pr_number,
                title=pr.title,
                state=pr.state.value,
                merged=pr.merged,
                merged_at=pr.merged_at,
                author_login=pr.author_login,
                html_url=pr.html_url,
                exp_awarded=int(exp_row) if exp_row else 0,
                tasks=list(task_rows),
            )
        )

    student_brief = StudentBrief.model_validate(student)
    student_brief.streak = _streak_map(db, cohort).get(student.id, 0)

    # Feature 4 — post-launch format compliance (advisory). Reads existing
    # PR rows + commit messages only; None percent = every PR grandfathered.
    compliance = metrics_for(compliance_map(db, cohort), student.id)

    return StudentProfile(
        student=student_brief,
        progress_percent=_progress_percent(student.completed_task_count, task_total),
        remaining_tasks=max(task_total - student.completed_task_count, 0),
        weekly_exp=[{"week": k, "exp": v} for k, v in sorted(weekly.items())],
        recent_prs=recent,
        completed_task_ids=list(completed_ids),
        week_progress=week_progress,
        streak=student_brief.streak,
        mapping_confidence=student.mapping_confidence,
        mapping_evidence=student.mapping_evidence,
        compliant_prs=compliance["compliant_prs"],
        non_compliant_prs=compliance["non_compliant_prs"],
        compliance_percent=compliance["compliance_percent"],
    )


# -- leaderboard -----------------------------------------------------------


@router.get("/leaderboard", response_model=LeaderboardResponse)
def leaderboard(
    scope: str = Query("overall", pattern="^(overall|week)$"),
    week: int | None = Query(None, ge=1, le=15),
    db: Session = Depends(get_db),
) -> LeaderboardResponse:
    cohort = _active_cohort(db)
    streaks = _streak_map(db, cohort)

    if scope == "week":
        if week is None:
            week = db.execute(
                select(Week.week_number)
                .join(Task, Task.week_id == Week.id)
                .join(TaskCompletion, TaskCompletion.task_id == Task.id)
                .where(Week.cohort_id == cohort.id)
                .group_by(Week.week_number)
                .order_by(func.count(TaskCompletion.id).desc())
                .limit(1)
            ).scalar_one_or_none() or 1

        # Weekly scope: EXP earned from PRs merged during that ISO week is not
        # tracked separately, so weekly scope ranks by tasks completed in the
        # week's curriculum + that week's EXP proxy. We rank by completed tasks
        # in the week, tie-broken by EXP — deterministic and documented.
        rows = db.execute(
            select(Student, func.count(TaskCompletion.id).label("week_done"))
            .select_from(Student)
            .join(TaskCompletion, TaskCompletion.student_id == Student.id)
            .join(Task, Task.id == TaskCompletion.task_id)
            .where(Student.cohort_id == cohort.id, Task.week_id.in_(
                select(Week.id).where(Week.cohort_id == cohort.id, Week.week_number == week)
            ))
            .group_by(Student.id)
            .order_by(func.count(TaskCompletion.id).desc(), Student.exp_total.desc(), Student.roll_no)
        ).all()

        items = []
        for index, (student, done) in enumerate(rows, start=1):
            week_total = db.execute(
                select(func.count(Task.id))
                .join(Week, Week.id == Task.week_id)
                .where(Week.cohort_id == cohort.id, Week.week_number == week)
            ).scalar_one()
            items.append(
                LeaderboardRow(
                    rank=index,
                    roll_no=student.roll_no,
                    full_name=student.full_name,
                    github_username=student.github_username,
                    avatar_url=student.avatar_url,
                    exp_total=student.exp_total,
                    merged_pr_count=student.merged_pr_count,
                    completed_task_count=student.completed_task_count,
                    progress_percent=_progress_percent(int(done), week_total),
                    streak=streaks.get(student.id, 0),
                )
            )
        return LeaderboardResponse(
            scope="week",
            week=week,
            tie_break_rule="Weekly scope: tasks completed in the week, then total EXP, then roll number.",
            items=items,
            generated_at=datetime.now(timezone.utc),
        )

    # Overall scope: rank from the DB projection (rebuilt after every sync).
    students = list(
        db.execute(
            select(Student)
            .where(Student.cohort_id == cohort.id, Student.enrollment_status == "enrolled")
            .order_by(Student.rank.is_(None), Student.rank, Student.roll_no)
        ).scalars()
    )
    task_total = db.execute(select(func.count(Task.id)).where(Task.cohort_id == cohort.id)).scalar_one()

    items = [
        LeaderboardRow(
            rank=s.rank or index,
            roll_no=s.roll_no,
            full_name=s.full_name,
            github_username=s.github_username,
            avatar_url=s.avatar_url,
            exp_total=s.exp_total,
            merged_pr_count=s.merged_pr_count,
            completed_task_count=s.completed_task_count,
            progress_percent=_progress_percent(s.completed_task_count, task_total),
            streak=streaks.get(s.id, 0),
        )
        for index, s in enumerate(students, start=1)
    ]
    return LeaderboardResponse(
        scope="overall",
        week=None,
        tie_break_rule=TIE_BREAK_RULE,
        items=items,
        generated_at=datetime.now(timezone.utc),
    )


# -- curriculum ------------------------------------------------------------


@router.get("/curriculum", response_model=CurriculumResponse)
def curriculum(
    week: int | None = Query(None, ge=1, le=15),
    student: str | None = Query(None, description="Roll number — includes completion state"),
    db: Session = Depends(get_db),
) -> CurriculumResponse:
    cohort = _active_cohort(db)
    task_total = db.execute(select(func.count(Task.id)).where(Task.cohort_id == cohort.id)).scalar_one()

    weeks = list(
        db.execute(
            select(Week).where(Week.cohort_id == cohort.id).order_by(Week.week_number)
        ).scalars()
    )

    completed_ids: set[str] = set()
    if student:
        stu = db.execute(
            select(Student).where(Student.cohort_id == cohort.id, Student.roll_no == student.upper())
        ).scalar_one_or_none()
        if stu is not None:
            completed_ids = set(
                db.execute(
                    select(Task.task_id)
                    .join(TaskCompletion, TaskCompletion.task_id == Task.id)
                    .where(TaskCompletion.student_id == stu.id)
                ).scalars()
            )

    out: list[WeekOut] = []
    for w in weeks:
        if week is not None and w.week_number != week:
            continue
        groups_out: list[GroupOut] = []
        done = 0
        total = 0
        for g in w.groups:
            tasks_out: list[TaskOut] = []
            for t in g.tasks:
                tasks_out.append(
                    TaskOut(
                        task_id=t.task_id,
                        name=t.name,
                        description=t.description,
                        is_milestone=g.is_milestone,
                        completed=t.task_id in completed_ids,
                    )
                )
                total += 1
                if t.task_id in completed_ids:
                    done += 1
            groups_out.append(
                GroupOut(name=g.name, is_milestone=g.is_milestone, tasks=tasks_out)
            )
        out.append(
            WeekOut(
                week_number=w.week_number,
                title=w.title,
                groups=groups_out,
                completed_count=done,
                total_count=total,
            )
        )

    return CurriculumResponse(cohort=cohort.slug, total_tasks=task_total, weeks=out)


# -- github activity -------------------------------------------------------


@router.get("/activity/prs", response_model=ActivityResponse)
def activity(
    student: str | None = Query(None),
    status: str | None = Query(None, pattern="^(merged|open|closed_unmerged|all)$"),
    week: int | None = Query(None, ge=1, le=15),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> ActivityResponse:
    cohort = _active_cohort(db)
    repo = f"{cohort.repo_owner}/{cohort.repo_name}"

    stmt = select(PullRequest).where(PullRequest.repo_full_name == repo)
    count_stmt = select(func.count(PullRequest.id)).where(PullRequest.repo_full_name == repo)

    if status == "merged":
        stmt = stmt.where(PullRequest.merged.is_(True))
        count_stmt = count_stmt.where(PullRequest.merged.is_(True))
    elif status == "open":
        stmt = stmt.where(PullRequest.state == "open")
        count_stmt = count_stmt.where(PullRequest.state == "open")
    elif status == "closed_unmerged":
        stmt = stmt.where(PullRequest.state == "closed", PullRequest.merged.is_(False))
        count_stmt = count_stmt.where(PullRequest.state == "closed", PullRequest.merged.is_(False))

    if student:
        stu = db.execute(
            select(Student).where(Student.cohort_id == cohort.id, Student.roll_no == student.upper())
        ).scalar_one_or_none()
        if stu is None:
            return ActivityResponse(items=[], total=0, counts={})
        stmt = stmt.where(PullRequest.student_id == stu.id)
        count_stmt = count_stmt.where(PullRequest.student_id == stu.id)

    if week is not None:
        week_row = db.execute(
            select(Week).where(Week.cohort_id == cohort.id, Week.week_number == week)
        ).scalar_one_or_none()
        if week_row is None:
            return ActivityResponse(items=[], total=0, counts={})
        # Map tasks of that week back to the PRs that completed them.
        pr_ids = select(TaskCompletion.pr_id).join(Task, Task.id == TaskCompletion.task_id).where(
            Task.week_id == week_row.id, TaskCompletion.pr_id.is_not(None)
        )
        stmt = stmt.where(PullRequest.id.in_(pr_ids))
        count_stmt = count_stmt.where(PullRequest.id.in_(pr_ids))

    total = db.execute(count_stmt).scalar_one()
    prs = list(
        db.execute(
            stmt.order_by(PullRequest.merged_at.desc().nullslast(), PullRequest.pr_number.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).scalars()
    )

    items: list[PRHistoryItem] = []
    for pr in prs:
        exp_row = db.execute(
            select(ExpTransaction.amount).where(
                ExpTransaction.repo_full_name == pr.repo_full_name,
                ExpTransaction.pr_number == pr.pr_number,
            )
        ).scalar_one_or_none()
        task_rows = db.execute(
            select(Task.task_id)
            .join(TaskCompletion, TaskCompletion.task_id == Task.id)
            .where(TaskCompletion.pr_id == pr.id)
        ).scalars().all()
        items.append(
            PRHistoryItem(
                pr_number=pr.pr_number,
                title=pr.title,
                state=pr.state.value,
                merged=pr.merged,
                merged_at=pr.merged_at,
                author_login=pr.author_login,
                html_url=pr.html_url,
                exp_awarded=int(exp_row) if exp_row else 0,
                tasks=list(task_rows),
            )
        )

    counts = {
        "merged": db.execute(
            select(func.count(PullRequest.id)).where(
                PullRequest.repo_full_name == repo, PullRequest.merged.is_(True)
            )
        ).scalar_one(),
        "open": db.execute(
            select(func.count(PullRequest.id)).where(
                PullRequest.repo_full_name == repo, PullRequest.state == "open"
            )
        ).scalar_one(),
        "closed_unmerged": db.execute(
            select(func.count(PullRequest.id)).where(
                PullRequest.repo_full_name == repo,
                PullRequest.state == "closed",
                PullRequest.merged.is_(False),
            )
        ).scalar_one(),
        "total": db.execute(
            select(func.count(PullRequest.id)).where(PullRequest.repo_full_name == repo)
        ).scalar_one(),
    }

    return ActivityResponse(items=items, total=total, counts=counts)
