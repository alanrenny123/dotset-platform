"""Feature 3 — inactivity / "silent dropout" radar.

Pure PostgreSQL data, **zero GitHub API calls**: a student's last activity is
the latest of their merged pull requests (``pull_requests.merged_at``) and
their task credits (``task_completions.verified_at`` — the completion's
``completed_at``). Students such as DE4 have ``github_username = NULL`` but
backfilled completions, so they must show real activity instead of looking
dropped out.

Advisory only: nothing here feeds EXP, the Option 1 streak rule or the
Feature 2 week deadlines — it is a radar for invigilators, not a penalty.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import PullRequest, TaskCompletion
from .punctuality import as_utc

ActivityStatus = Literal["active", "slowing", "at_risk", "unmapped"]

ACTIVE_MAX_DAYS = 7     # idle <= 7 days  -> active
SLOWING_MAX_DAYS = 14   # idle 8..14 days -> slowing; > 14 -> at_risk

ALL_STATUSES: tuple[ActivityStatus, ...] = ("active", "slowing", "at_risk", "unmapped")


def classify_activity(
    github_username: str | None,
    last_activity_at: datetime | None,
    now: datetime | None = None,
) -> tuple[int | None, ActivityStatus]:
    """``(days_since_last_activity, activity_status)`` for one student.

    * no activity at all: ``unmapped`` when there is no GitHub account to
      watch, ``at_risk`` when a mapped student has produced nothing
    * ``days`` is whole days elapsed (floor), clamped at 0 for future
      timestamps: <= 7 active, 8..14 slowing, > 14 at_risk
    """
    if last_activity_at is None:
        return None, ("unmapped" if github_username is None else "at_risk")
    now = now or datetime.now(timezone.utc)
    days = max(0, (as_utc(now) - as_utc(last_activity_at)).days)
    if days <= ACTIVE_MAX_DAYS:
        return days, "active"
    if days <= SLOWING_MAX_DAYS:
        return days, "slowing"
    return days, "at_risk"


def last_activity_map(db: Session) -> dict[int, datetime]:
    """student_id -> latest of (merged PR merged_at, completion verified_at).

    Two grouped queries — no N+1 and no network. ``MAX`` skips NULLs, so
    unmerged/closed PR rows and NULL merged_at never pollute the result.
    """
    pr_last = dict(
        db.execute(
            select(PullRequest.student_id, func.max(PullRequest.merged_at))
            .where(PullRequest.student_id.is_not(None), PullRequest.merged.is_(True))
            .group_by(PullRequest.student_id)
        ).all()
    )
    tc_last = dict(
        db.execute(
            select(TaskCompletion.student_id, func.max(TaskCompletion.verified_at))
            .group_by(TaskCompletion.student_id)
        ).all()
    )

    out: dict[int, datetime] = {}
    for sid, ts in pr_last.items():
        out[int(sid)] = ts
    for sid, ts in tc_last.items():
        sid, ts = int(sid), ts
        current = out.get(sid)
        if current is None or as_utc(ts) > as_utc(current):
            out[sid] = ts
    return out


def activity_for_student(
    github_username: str | None,
    last_activity_at: datetime | None,
    now: datetime | None = None,
) -> dict:
    """API payload fragment for one student."""
    days, status = classify_activity(github_username, last_activity_at, now)
    return {
        "last_activity_at": last_activity_at,
        "days_since_last_activity": days,
        "activity_status": status,
    }
