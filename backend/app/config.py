"""Central configuration. All secrets come from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BASE_DIR.parent


def _env(name: str, default: str | None = None, *, required: bool = False) -> str:
    value = os.environ.get(name, default)
    if required and (value is None or value == ""):
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value if value is not None else ""


@dataclass(frozen=True)
class Settings:
    # Database
    database_url: str = field(
        default_factory=lambda: _env(
            "DATABASE_URL",
            "postgresql+psycopg://dotset:dotset_dev_pw@localhost:5432/dotset",
        )
    )

    # GitHub (public repository — no company credentials required)
    github_repo_owner: str = field(default_factory=lambda: _env("GITHUB_REPO_OWNER", "StartwithDot"))
    github_repo_name: str = field(
        default_factory=lambda: _env("GITHUB_REPO_NAME", "DATA_ENGINEERING_SPRINT-1")
    )
    # Optional: a read-only token owned by the DEVELOPER (not the company).
    # Raises the unauthenticated 60 req/h limit to 5000. Never required.
    github_token: str = field(default_factory=lambda: _env("GITHUB_TOKEN", ""))
    github_api_base: str = field(default_factory=lambda: _env("GITHUB_API_BASE", "https://api.github.com"))
    github_page_size: int = field(default_factory=lambda: int(_env("GITHUB_PAGE_SIZE", "100")))

    # Sync
    sync_interval_minutes: int = field(default_factory=lambda: int(_env("SYNC_INTERVAL_MINUTES", "15")))
    sync_enabled: bool = field(default_factory=lambda: _env("SYNC_ENABLED", "1") not in ("0", "false", "no"))

    # Auth
    secret_key: str = field(
        default_factory=lambda: _env("SECRET_KEY", "dev-only-secret-change-me-in-production")
    )
    session_ttl_hours: int = field(default_factory=lambda: int(_env("SESSION_TTL_HOURS", "24")))
    secure_cookies: bool = field(default_factory=lambda: _env("SECURE_COOKIES", "0") == "1")

    # Bootstrap admin (created on first run)
    admin_email: str = field(default_factory=lambda: _env("ADMIN_EMAIL", "admin@dotset.local"))
    admin_password: str = field(default_factory=lambda: _env("ADMIN_PASSWORD", "dotset-admin-change-me"))

    # Data files
    curriculum_file: str = field(
        default_factory=lambda: _env("CURRICULUM_FILE", str(REPO_ROOT / "docs" / "curriculum.json"))
    )
    roster_file: str = field(
        default_factory=lambda: _env("ROSTER_FILE", str(REPO_ROOT / "docs" / "student-mapping-seed.json"))
    )

    @property
    def repo_full_name(self) -> str:
        return f"{self.github_repo_owner}/{self.github_repo_name}"


settings = Settings()
