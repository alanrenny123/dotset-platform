"""Shared test fixtures.

Uses a real PostgreSQL database (dotset_test) so the actual constraints —
UNIQUE, CHECK, FK — are exercised, not mocked away.
"""

from __future__ import annotations

import os
import uuid

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

# Must be set before app modules import settings.
os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://dotset:dotset_dev_pw@localhost:5432/dotset_test")
os.environ.setdefault("SYNC_ENABLED", "0")          # no background jobs in tests
os.environ.setdefault("SECRET_KEY", "test-secret-key-for-unit-tests-0123456789")

from app.db import Base  # noqa: E402
from app import models  # noqa: E402,F401
from app.seed import seed_all  # noqa: E402
from app.github_client import PRRecord  # noqa: E402


ADMIN_EMAIL = "admin@dotset.local"


def _recreate_test_database() -> None:
    """Drop & recreate dotset_test so every session starts clean."""
    admin_url = "postgresql+psycopg://dotset:dotset_dev_pw@localhost:5432/postgres"
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                          "WHERE datname = 'dotset_test' AND pid <> pg_backend_pid()"))
        conn.execute(text("DROP DATABASE IF EXISTS dotset_test"))
        conn.execute(text("CREATE DATABASE dotset_test"))
    admin_engine.dispose()


@pytest.fixture(scope="session")
def engine():
    _recreate_test_database()
    eng = create_engine(os.environ["DATABASE_URL"], future=True)
    Base.metadata.create_all(eng)
    yield eng
    eng.dispose()
    # The FastAPI app owns a separate global engine — drop its connections
    # before dropping the database.
    with create_engine(
        "postgresql+psycopg://dotset:dotset_dev_pw@localhost:5432/postgres",
        isolation_level="AUTOCOMMIT",
    ).connect() as conn:
        conn.execute(text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                          "WHERE datname = 'dotset_test' AND pid <> pg_backend_pid()"))
        conn.execute(text("DROP DATABASE IF EXISTS dotset_test"))


def _reset_and_seed(engine) -> None:
    """Truncate every table and re-seed — the sync pipeline commits internally,
    so a simple transaction rollback cannot isolate tests."""
    from sqlalchemy import inspect

    inspector = inspect(engine)
    tables = sorted(inspector.get_table_names(), key=len, reverse=True)
    tables = [t for t in tables if t != "alembic_version"]
    with engine.begin() as conn:
        if tables:
            conn.exec_driver_sql(
                "TRUNCATE TABLE " + ", ".join(f'"{t}"' for t in tables) + " RESTART IDENTITY CASCADE"
            )
    session = sessionmaker(bind=engine, autoflush=False, future=True)()
    try:
        seed_all(session)
    finally:
        session.close()


@pytest.fixture()
def db(engine):
    """Isolated, seeded session per test. State is wiped before each test."""
    _reset_and_seed(engine)
    session = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


@pytest.fixture()
def seeded_db(db):
    """Alias kept for readability in business-rule tests."""
    return db


def make_pr(
    number: int,
    *,
    author: str,
    merged: bool = True,
    title: str | None = None,
    body: str | None = None,
    state: str = "closed",
    merged_at=None,
    merged_by: str | None = None,
) -> PRRecord:
    from datetime import datetime, timezone

    return PRRecord(
        number=number,
        title=title,
        body=body,
        state=state,
        merged=merged,
        merged_at=(merged_at or datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)) if merged else None,
        closed_at=datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc),
        author_login=author,
        head_ref=f"branch-{number}",
        html_url=f"https://example.test/pull/{number}",
        updated_at=datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc),
        # Feature 5 — only the GitHub DETAIL endpoint carries merged_by, so
        # the list payload (default) leaves it None unless a test sets it.
        merged_by=merged_by,
    )


class FakeGitHubClient:
    """In-memory GitHub client with the same interface as GitHubClient."""

    def __init__(
        self,
        prs: list[PRRecord] | None = None,
        commits: dict[int, list[str]] | None = None,
        files: dict[int, list] | None = None,
    ):
        self.prs = prs or []
        self.commits = commits or {}
        # Changed-file payloads per PR number (Feature 1 sanity checks). Each
        # entry is a PRFile or a {"path", "additions", ...} dict; a PR with no
        # entry reports an empty file list (nothing to inspect).
        self.files = files or {}
        self.files_calls = 0
        self.api_calls = 0
        self.rate_limit = type("RL", (), {"remaining": 60, "limit": 60, "reset_at": None})()

    @property
    def repo_full_name(self) -> str:
        return "StartwithDot/DATA_ENGINEERING_SPRINT-1"

    def close(self) -> None:
        pass

    def iter_pull_requests(self, state: str = "all"):
        self.api_calls += 1
        yield from self.prs

    def get_pull_request(self, number: int) -> PRRecord:
        self.api_calls += 1
        return next(p for p in self.prs if p.number == number)

    def iter_pr_commits(self, number: int):
        self.api_calls += 1
        from app.github_client import CommitRecord
        for i, msg in enumerate(self.commits.get(number, [])):
            yield CommitRecord(sha=f"sha-{number}-{i}", message=msg, author_login=None, committed_at=None)

    def get_pr_files(self, number: int):
        self.files_calls += 1
        from app.github_client import PRFile

        out = []
        for entry in self.files.get(number, []):
            if isinstance(entry, PRFile):
                out.append(entry)
            else:
                out.append(
                    PRFile(
                        path=entry["path"],
                        additions=int(entry.get("additions", 0)),
                        deletions=int(entry.get("deletions", 0)),
                        changes=int(
                            entry.get(
                                "changes",
                                int(entry.get("additions", 0)) + int(entry.get("deletions", 0)),
                            )
                        ),
                    )
                )
        return out
