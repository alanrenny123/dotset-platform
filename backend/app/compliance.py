"""Feature 4 — post-launch commit/PR format compliance tracker.

Advisory metric for invigilators: who follows the standard task-declaration
format *after* launch, **without penalizing pre-launch historical PRs**.

Rules (pure PostgreSQL data — zero extra GitHub API calls):

* **Grandfathering** — a merged PR is excluded from scoring when the cohort
  has no ``compliance_cutoff_at`` (tracking disabled) or when its
  ``merged_at`` is strictly before the cutoff. Unknown ``merged_at`` is also
  grandfathered: lateness can never be proven, so nothing is ever penalized
  on missing data.
* **Post-cutoff evaluation** — a mapped merged PR at/after the cutoff is
  *compliant* when its **title or non-merge commit messages** declare at
  least one **valid cohort curriculum task ID** in a clean/recognizable
  format (``task_parser.extract`` validated against the cohort's task ids);
  otherwise *non-compliant*. Merge-commit boilerplate never counts.
* ``compliance_percent`` = compliant / (compliant + non_compliant) * 100,
  rounded to 1 decimal — ``None`` while no post-cutoff PR exists.

Advisory only: nothing here feeds EXP, streaks, deadlines or the activity
radar — compliance never rewrites earned data.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Cohort, PullRequest, PullRequestCommit, Task, Week
from .punctuality import as_utc
from .task_parser import extract, is_merge_noise

# Per-student bucket shape returned by ``compliance_map``.
ComplianceBucket = dict  # {"compliant_prs": int, "non_compliant_prs": int,
#                          "grandfathered_prs": int, "compliance_percent": float | None}


def is_grandfathered(merged_at: datetime | None, cutoff: datetime | None) -> bool:
    """True when the PR is exempt from format scoring.

    No cutoff at all -> everything is grandfathered (pre-launch state).
    ``merged_at`` before the cutoff -> historical, never penalized.
    """
    if cutoff is None:
        return True
    if merged_at is None:
        return True  # unknown date can never be proven late
    return as_utc(merged_at) < as_utc(cutoff)


def pr_is_compliant(
    title: str | None,
    commit_messages: list[str],
    known_task_ids: set[str],
) -> bool:
    """Does the PR (title + NON-merge commit messages) declare a valid task id?

    Merge/revert boilerplate is filtered out first — a merge commit must
    never make a PR look compliant. Body is deliberately NOT scanned: the
    standard asks for the title or the commits the student actually wrote.
    """
    real_messages = [m for m in commit_messages if m and not is_merge_noise(m)]
    result = extract(title=title, commit_messages=real_messages, known_task_ids=known_task_ids)
    return bool(result.valid_task_ids)


def _cohort_task_ids(db: Session, cohort: Cohort) -> set[str]:
    return set(
        db.execute(
            select(Task.task_id)
            .join(Week, Week.id == Task.week_id)
            .where(Week.cohort_id == cohort.id)
        ).scalars()
    )


def compliance_map(db: Session, cohort: Cohort) -> dict[int, ComplianceBucket]:
    """student_id -> compliance metrics for every student with a mapped merged PR.

    Three queries total (task ids, merged PRs, their commit messages) and the
    classification runs in Python — no N+1 and no network. Students with no
    merged PRs are absent from the map; callers use ``metrics_for`` so they
    still get a well-formed zero/None bucket.
    """
    cutoff = cohort.compliance_cutoff_at
    known_task_ids = _cohort_task_ids(db, cohort)

    pr_rows = db.execute(
        select(PullRequest.id, PullRequest.student_id, PullRequest.title, PullRequest.merged_at)
        .where(
            PullRequest.merged.is_(True),
            PullRequest.student_id.is_not(None),
        )
    ).all()

    commit_messages: dict[int, list[str]] = {}
    for pr_id, message in db.execute(
        select(PullRequestCommit.pr_id, PullRequestCommit.message)
        .join(PullRequest, PullRequest.id == PullRequestCommit.pr_id)
        .where(
            PullRequest.merged.is_(True),
            PullRequest.student_id.is_not(None),
        )
    ).all():
        commit_messages.setdefault(int(pr_id), []).append(message)

    out: dict[int, ComplianceBucket] = {}
    for pr_id, student_id, title, merged_at in pr_rows:
        bucket = out.setdefault(
            int(student_id),
            {
                "compliant_prs": 0,
                "non_compliant_prs": 0,
                "grandfathered_prs": 0,
                "compliance_percent": None,
            },
        )
        if is_grandfathered(merged_at, cutoff):
            bucket["grandfathered_prs"] += 1
        elif pr_is_compliant(title, commit_messages.get(int(pr_id), []), known_task_ids):
            bucket["compliant_prs"] += 1
        else:
            bucket["non_compliant_prs"] += 1

    for bucket in out.values():
        bucket["compliance_percent"] = _percent(bucket)

    return out


def _percent(bucket: dict) -> float | None:
    scored = bucket["compliant_prs"] + bucket["non_compliant_prs"]
    if scored == 0:
        return None
    return round(bucket["compliant_prs"] / scored * 100, 1)


def metrics_for(metrics: dict[int, ComplianceBucket], student_id: int) -> ComplianceBucket:
    """Well-formed bucket for any student (zeros + percent None by default)."""
    return metrics.get(
        student_id,
        {
            "compliant_prs": 0,
            "non_compliant_prs": 0,
            "grandfathered_prs": 0,
            "compliance_percent": None,
        },
    )
