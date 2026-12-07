"""15-minute background synchronization (spec Part 7.2).

APScheduler runs inside the FastAPI process — backend-owned, independent of any
browser. Manual SYNC NOW enqueues the same job under the same lock, so manual
and scheduled runs can never double-process.
"""

from __future__ import annotations

import logging

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger

from .config import settings
from .db import new_session
from .models import SyncTrigger
from .sync_service import SyncService

log = logging.getLogger("dotset.scheduler")

_scheduler: BackgroundScheduler | None = None


def run_sync_job(trigger: SyncTrigger = SyncTrigger.schedule) -> dict:
    """Execute one sync pass in its own session. Safe to call from anywhere."""
    db = new_session()
    try:
        service = SyncService(db)
        result = service.run(trigger=trigger)
        log.info("Sync (%s) finished: %s", trigger.value, result.as_dict())
        return result.as_dict()
    finally:
        db.close()


def _scheduled_job() -> None:
    try:
        run_sync_job(SyncTrigger.schedule)
    except Exception:  # noqa: BLE001 - a scheduler crash must not kill the app
        log.exception("Scheduled synchronization failed")


def start_scheduler() -> BackgroundScheduler | None:
    global _scheduler
    if not settings.sync_enabled:
        log.info("Scheduler disabled (SYNC_ENABLED=0)")
        return None
    if _scheduler is not None:
        return _scheduler

    _scheduler = BackgroundScheduler(
        timezone="UTC",
        job_defaults={"coalesce": True, "max_instances": 1, "misfire_grace_time": 60},
    )
    _scheduler.add_job(
        _scheduled_job,
        trigger=IntervalTrigger(minutes=settings.sync_interval_minutes),
        id="github_sync",
        name=f"GitHub sync every {settings.sync_interval_minutes} minutes",
        replace_existing=True,
    )
    _scheduler.start()
    log.info(
        "Scheduler started: GitHub sync every %s minutes", settings.sync_interval_minutes
    )
    return _scheduler


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
        log.info("Scheduler stopped")
