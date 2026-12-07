"""DOTSET FastAPI application entry point."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .db import new_session
from .routers import admin as admin_router
from .routers import auth as auth_router
from .routers import public as public_router
from .scheduler import start_scheduler, stop_scheduler

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s [%(name)s] %(message)s",
)
log = logging.getLogger("dotset")


def _bootstrap() -> None:
    """Seed on startup if the database is empty (idempotent)."""
    from .seed import seed_all

    db = new_session()
    try:
        from sqlalchemy import select, func
        from .models import Cohort

        count = db.execute(select(func.count(Cohort.id))).scalar_one()
        if count == 0:
            log.info("Empty database detected — running seed")
            result = seed_all(db)
            log.info("Seed complete: %s", result)
        else:
            # Still ensure the admin user exists.
            from .seed import ensure_admin
            ensure_admin(db)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    _bootstrap()
    scheduler = start_scheduler()
    log.info("DOTSET backend ready — repo: %s", settings.repo_full_name)
    yield
    if scheduler is not None:
        stop_scheduler()


app = FastAPI(
    title="DOTSET Cohort Operations Platform",
    description=(
        "Cohort management, performance tracking and leaderboard platform with "
        "GitHub-based contribution verification. Public GitHub data only — no "
        "company credentials required."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(public_router.router)
app.include_router(auth_router.router)
app.include_router(admin_router.router)


@app.get("/health", tags=["ops"])
def health() -> dict:
    return {"status": "ok", "repo": settings.repo_full_name}
