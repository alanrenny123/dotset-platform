"""Advisory punctuality helpers (Feature 2 — week deadlines).

The deadline metric is *advisory only*: it labels a completion as on-time or
late for reporting, and never touches EXP, task credit or the Option 1
consecutive-streak rule (a week still counts as completed when pending == 0,
regardless of when the tasks were done).

Both rules and the UI agree on one thing: a week with ``due_date IS NULL``
has no deadline at all, so every completion is ``"no_deadline"``.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

Timeliness = Literal["on_time", "late", "no_deadline"]


def as_utc(dt: datetime | None) -> datetime | None:
    """Normalize to an aware UTC datetime (naive values are read as UTC).

    Admin payloads arrive from ``<input type="datetime-local">`` without a
    timezone suffix and ``DateTime(timezone=True)`` columns come back aware —
    comparing them raw would raise or silently skew the boundary.
    """
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def classify_timeliness(completed_at: datetime | None, due_date: datetime | None) -> Timeliness:
    """Label one completion against its week's deadline.

    * no deadline set            -> ``"no_deadline"``
    * completed_at <= due_date   -> ``"on_time"``  (boundary inclusive)
    * completed after due_date   -> ``"late"``

    ``completed_at`` is NOT NULL in the schema; if it were ever missing we
    cannot *prove* lateness, so the completion stays ``"on_time"``.
    """
    if due_date is None:
        return "no_deadline"
    if completed_at is None:
        return "on_time"
    return "on_time" if as_utc(completed_at) <= as_utc(due_date) else "late"
