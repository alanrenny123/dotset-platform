"""GitHub REST API client — public repository data only (spec Part 7).

Design constraints:
  * No company credentials. Optional GITHUB_TOKEN is owned by the developer and
    only raises the public rate limit; everything works unauthenticated.
  * Rate-limit aware: honours 403/429 + Retry-After + X-RateLimit-Reset.
  * Pagination with a hard safety cap.
  * Failures raise typed errors; they never mutate local data.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Iterator

import httpx

from .config import settings

log = logging.getLogger("dotset.github")


class GitHubError(Exception):
    """Base class for GitHub client failures."""


class RateLimitError(GitHubError):
    """403/429 rate limited. Carries reset epoch when known."""

    def __init__(self, message: str, reset_at: datetime | None = None, retry_after: int | None = None):
        super().__init__(message)
        self.reset_at = reset_at
        self.retry_after = retry_after


class GitHubUnavailable(GitHubError):
    """Network failure / 5xx. Caller must keep existing records untouched."""


@dataclass
class RateLimitInfo:
    limit: int | None = None
    remaining: int | None = None
    reset_at: datetime | None = None


@dataclass
class PRRecord:
    """Normalized pull request as returned by the list endpoint."""

    number: int
    title: str | None
    body: str | None
    state: str                 # open | closed
    merged: bool
    merged_at: datetime | None
    closed_at: datetime | None
    author_login: str
    head_ref: str | None
    html_url: str | None
    updated_at: datetime | None
    # Feature 5 — who merged it. Only the DETAIL endpoint carries `merged_by`
    # (verified: the list response omits the key entirely), so the list parser
    # leaves it None and sync fills it from one detail call per merged PR.
    merged_by: str | None = None


@dataclass
class CommitRecord:
    sha: str
    message: str | None
    author_login: str | None
    committed_at: datetime | None


@dataclass
class PRFile:
    """One changed file in a PR (folder-ownership / sanity checks, Feature 1)."""

    path: str
    additions: int
    deletions: int
    changes: int  # GitHub's own total (additions + deletions)


def _parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    # GitHub returns ISO-8601 with Z suffix.
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


class GitHubClient:
    """Thin, retry-aware client for the public REST API."""

    def __init__(
        self,
        owner: str | None = None,
        name: str | None = None,
        token: str | None = None,
        base_url: str | None = None,
        page_size: int | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.owner = owner or settings.github_repo_owner
        self.name = name or settings.github_repo_name
        self.base_url = (base_url or settings.github_api_base).rstrip("/")
        self.page_size = page_size or settings.github_page_size
        self.rate_limit = RateLimitInfo()

        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "DotsetCohortPlatform/1.0",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        tok = token if token is not None else settings.github_token
        if tok:
            headers["Authorization"] = f"Bearer {tok}"

        self._client = httpx.Client(
            base_url=self.base_url,
            headers=headers,
            timeout=httpx.Timeout(30.0, connect=10.0),
            transport=transport,
            follow_redirects=True,
        )
        self.api_calls = 0

    # -- lifecycle ---------------------------------------------------------

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "GitHubClient":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    @property
    def repo_full_name(self) -> str:
        return f"{self.owner}/{self.name}"

    # -- low level ---------------------------------------------------------

    def _record_rate_limit(self, response: httpx.Response) -> None:
        hdr = response.headers
        def _int(key: str) -> int | None:
            v = hdr.get(key)
            return int(v) if v and v.isdigit() else None

        self.rate_limit.limit = _int("x-ratelimit-limit") or self.rate_limit.limit
        self.rate_limit.remaining = _int("x-ratelimit-remaining") or self.rate_limit.remaining
        reset = _int("x-ratelimit-reset")
        if reset:
            self.rate_limit.reset_at = datetime.fromtimestamp(reset, tz=timezone.utc)

    def _get(self, path: str, params: dict[str, Any] | None = None) -> httpx.Response:
        """Single GET with rate-limit and availability handling."""
        try:
            response = self._client.get(path, params=params)
        except httpx.HTTPError as exc:
            raise GitHubUnavailable(f"Network error calling {path}: {exc}") from exc

        self.api_calls += 1
        self._record_rate_limit(response)

        if response.status_code in (403, 429):
            retry_after = response.headers.get("retry-after")
            raise RateLimitError(
                f"Rate limited ({response.status_code}) on {path}",
                reset_at=self.rate_limit.reset_at,
                retry_after=int(retry_after) if retry_after and retry_after.isdigit() else None,
            )
        if response.status_code >= 500:
            raise GitHubUnavailable(f"GitHub returned {response.status_code} on {path}")
        if response.status_code == 404:
            raise GitHubUnavailable(f"Not found (404): {path}")
        response.raise_for_status()
        return response

    def _paginate(self, path: str, params: dict[str, Any] | None = None) -> Iterator[dict[str, Any]]:
        """Yield items across pages, stopping on exhaustion or safety cap."""
        page = 1
        base_params = dict(params or {})
        base_params["per_page"] = self.page_size
        safety_cap = 50  # 50 pages * 100 = 5,000 items — far beyond this repo

        while page <= safety_cap:
            base_params["page"] = page
            response = self._get(path, params=base_params)
            items = response.json()
            if not isinstance(items, list) or not items:
                return
            yield from items
            if len(items) < self.page_size:
                return
            page += 1

    # -- public API --------------------------------------------------------

    def iter_pull_requests(self, state: str = "all") -> Iterator[PRRecord]:
        """All PRs for the repo. `state=all` covers open + closed (spec 7.1)."""
        for item in self._paginate(f"/repos/{self.owner}/{self.name}/pulls", {"state": state, "sort": "created", "direction": "asc"}):
            # The list endpoint sets merged_at only for merged PRs; `merged` is
            # authoritative here and re-checked against the detail endpoint
            # during sync for anything ambiguous.
            yield PRRecord(
                number=item["number"],
                title=item.get("title"),
                body=item.get("body"),
                state=item["state"],
                merged=item.get("merged_at") is not None,
                merged_at=_parse_dt(item.get("merged_at")),
                closed_at=_parse_dt(item.get("closed_at")),
                author_login=(item.get("user") or {}).get("login") or "unknown",
                head_ref=(item.get("head") or {}).get("ref"),
                html_url=item.get("html_url"),
                updated_at=_parse_dt(item.get("updated_at")),
                # List payloads have no merged_by key — parsed defensively so a
                # future API addition is picked up without a code change.
                merged_by=(item.get("merged_by") or {}).get("login"),
            )

    def get_pull_request(self, number: int) -> PRRecord:
        """Detail endpoint — authoritative for merged/merged_at/merged_by."""
        item = self._get(f"/repos/{self.owner}/{self.name}/pulls/{number}").json()
        return PRRecord(
            number=item["number"],
            title=item.get("title"),
            body=item.get("body"),
            state=item["state"],
            merged=bool(item.get("merged_at")),
            merged_at=_parse_dt(item.get("merged_at")),
            closed_at=_parse_dt(item.get("closed_at")),
            author_login=(item.get("user") or {}).get("login") or "unknown",
            head_ref=(item.get("head") or {}).get("ref"),
            html_url=item.get("html_url"),
            updated_at=_parse_dt(item.get("updated_at")),
            merged_by=(item.get("merged_by") or {}).get("login"),
        )

    def iter_pr_commits(self, number: int) -> Iterator[CommitRecord]:
        for item in self._paginate(f"/repos/{self.owner}/{self.name}/pulls/{number}/commits"):
            commit = item.get("commit") or {}
            author = item.get("author") or commit.get("author") or {}
            yield CommitRecord(
                sha=item["sha"],
                message=commit.get("message"),
                author_login=author.get("login"),
                committed_at=_parse_dt(commit.get("author", {}).get("date")),
            )

    def get_pr_files(self, number: int) -> list[PRFile]:
        """Changed files for one PR — folder-ownership & sanity checks (Feature 1).

        GET /repos/{owner}/{name}/pulls/{number}/files, paginated through the
        shared helper (same rate-limit / availability handling: RateLimitError
        and GitHubError propagate untouched so callers keep their savepoint
        semantics). Deliberately NOT called for the historical PR backfill —
        sync_service only invokes it for newly discovered or newly merged PRs.
        """
        files: list[PRFile] = []
        for item in self._paginate(f"/repos/{self.owner}/{self.name}/pulls/{number}/files"):
            files.append(
                PRFile(
                    path=item.get("filename") or "",
                    additions=int(item.get("additions") or 0),
                    deletions=int(item.get("deletions") or 0),
                    changes=int(item.get("changes") or 0),
                )
            )
        return files

    def get_rate_limit(self) -> RateLimitInfo:
        try:
            self._get("/rate_limit")
        except GitHubError:
            pass  # rate_limit endpoint itself may be limited; keep last known
        return self.rate_limit

    def wait_for_reset(self, max_seconds: int = 3600) -> None:
        """Block until the rate limit window resets (used only in backfill)."""
        if self.rate_limit.reset_at is None:
            return
        now = datetime.now(timezone.utc)
        wait = (self.rate_limit.reset_at - now).total_seconds() + 2
        if 0 < wait <= max_seconds:
            log.warning("Rate limit hit; sleeping %.0fs until reset", wait)
            time.sleep(wait)
