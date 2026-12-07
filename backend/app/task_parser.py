"""Task declaration extraction (spec Part 5).

Accepts every reasonable format students actually use, validated against the
real curriculum. Observed in the live repository:

    G0.1 first commit and setup check            <- canonical
    s1.2 create raw mca table                    <- lowercase tolerated
    B1.1 write discovery brief                   <- leading whitespace tolerated
    DE-TASK: W01 | G0.1, G0.2, B1.1             <- standardized compound form
    Week 1 - G0.1, G0.2, B1.1                   <- PR title form
    G0 2 snowflake                               <- space instead of dot
    g0.1 DE14 setup check fixed                  <- embedded in prose
    Week2 work / task_1 / TASK 1                 <- no id -> verification queue
    Merge branch 'week2-work-new' of ...         <- noise, must yield nothing

Never invents completion: unknown IDs are returned separately for the queue.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

# The six curriculum letters: G B S P D A (case-insensitive — real commits use
# lowercase, e.g. "s1.2 create raw mca table").
_TASK_CANONICAL_RE = re.compile(r"\b([GBSPDA])(\d{1,2})\.(\d{1,2})\b", re.IGNORECASE)
# "G0 2" / "G0,2" — letter+group, separator, task number (observed in repo).
_TASK_SPACED_RE = re.compile(r"\b([GBSPDA])(\d{1,2})\s*[.,]\s*(\d{1,2})", re.IGNORECASE)
# Strictly "G0 2" with a space and no punctuation.
_TASK_GAP_RE = re.compile(r"\b([GBSPDA])(\d{1,2})\s+(\d{1,2})\b", re.IGNORECASE)
# Any letter+digits.digits — used to DETECT candidates that are not in the
# curriculum (e.g. "Z9.9") so they can be queued as invalid, never invented.
_ANY_TASK_RE = re.compile(r"\b([A-Za-z])(\d{1,2})\.(\d{1,2})\b")

# Explicit "DE-TASK: W01 | ..." declaration encouraged by the UI/docs.
_DE_TASK_RE = re.compile(
    r"DE-TASK\s*:\s*W(\d{1,2})\s*\|\s*([A-Za-z0-9.,\s/]+)", re.IGNORECASE
)

# "Week 1 - G0.1, G0.2" / "Week 1: G0.1" / "W01 | G0.1"
_WEEK_PREFIX_RE = re.compile(r"\bW(?:EEK)?\s*(\d{1,2})\s*[-:|]\s*", re.IGNORECASE)

# Merge-commit noise: never yields tasks.
_MERGE_NOISE_RE = re.compile(
    r"^\s*(Merge (branch|remote-tracking|pull request)|Revert |Merge commit)", re.IGNORECASE
)


def is_merge_noise(text: str | None) -> bool:
    """True for merge/revert boilerplate that never carries a real declaration.

    Public so compliance scoring (Feature 4) can drop merge commits *before*
    extraction — a merge commit must never make a PR look compliant.
    """
    return bool(text and _MERGE_NOISE_RE.search(text))

# A DE roll number appearing in text (used only to help disambiguate, never as a task).
_DE_ROLL_RE = re.compile(r"\bDE\s?0?(\d{1,2})\b")


@dataclass
class ExtractionResult:
    """Outcome of scanning one PR (title + body + all commit messages)."""

    valid_task_ids: list[str] = field(default_factory=list)       # exist in curriculum
    invalid_task_ids: list[str] = field(default_factory=list)     # parsed but unknown
    declared_week: int | None = None                              # W01 / Week 1 hint
    sources: dict[str, list[str]] = field(default_factory=dict)   # task_id -> [where found]

    @property
    def has_any_declaration(self) -> bool:
        return bool(self.valid_task_ids or self.invalid_task_ids)


def _normalize(letter: str, group: str, task: str) -> str:
    """'G', '0', '1' -> 'G0.1' (matches the curriculum's task id format)."""
    return f"{letter.upper()}{int(group)}.{int(task)}"


def extract_from_text(text: str) -> tuple[list[str], int | None]:
    """Return (candidate task ids, week hint) found in a single text block.

    Candidates are de-duplicated and preserve first-seen order. Unknown ids
    (e.g. "Z9.9") are included here; classification into valid/invalid
    happens in :func:`extract` against the curriculum.
    """
    if not text:
        return [], None

    found: list[str] = []
    week_hint: int | None = None

    def _add(letter: str, group: str, task: str) -> None:
        tid = _normalize(letter, group, task)
        if tid not in found:
            found.append(tid)

    # 1. Standardized compound declaration ("DE-TASK: W01 | G0.1, G0.2").
    for m in _DE_TASK_RE.finditer(text):
        week_hint = week_hint or int(m.group(1))
        for chunk in re.split(r"[,\s]+", m.group(2).strip()):
            if not chunk:
                continue
            sub = (
                _TASK_CANONICAL_RE.fullmatch(chunk)
                or _TASK_SPACED_RE.fullmatch(chunk)
                or _TASK_GAP_RE.fullmatch(chunk)
            )
            if sub:
                _add(sub.group(1), sub.group(2), sub.group(3))

    # 2. Week prefix gives a week hint ("Week 1 - G0.1, G0.2").
    wm = _WEEK_PREFIX_RE.search(text)
    if wm:
        week_hint = week_hint or int(wm.group(1))

    # 3. Canonical ids anywhere in the text ("G0.1", "s1.2", "g0.1").
    for m in _TASK_CANONICAL_RE.finditer(text):
        _add(m.group(1), m.group(2), m.group(3))

    # 4. Spaced/odd forms ("G0 2 snowflake", "G0,2").
    for regex in (_TASK_SPACED_RE, _TASK_GAP_RE):
        for m in regex.finditer(text):
            _add(m.group(1), m.group(2), m.group(3))

    # 5. Detect non-curriculum letter ids ("Z9.9") so they can be queued as
    #    invalid instead of silently dropped. Never invented as completions.
    for m in _ANY_TASK_RE.finditer(text):
        _add(m.group(1), m.group(2), m.group(3))

    return found, week_hint


def extract(
    *,
    title: str | None = None,
    body: str | None = None,
    commit_messages: list[str] | None = None,
    known_task_ids: set[str],
) -> ExtractionResult:
    """Scan PR title, body and commits; validate against the curriculum.

    Priority order (spec Part 5.2): commits -> title -> body. All sources are
    scanned; a task found anywhere is credited. Merge-commit noise is ignored.
    """
    result = ExtractionResult()

    def _absorb(text: str | None, source: str) -> None:
        if not text:
            return
        if _MERGE_NOISE_RE.search(text) and not _TASK_CANONICAL_RE.search(text):
            return
        ids, week = extract_from_text(text)
        if week and result.declared_week is None:
            result.declared_week = week
        for tid in ids:
            if tid in known_task_ids:
                if tid not in result.valid_task_ids:
                    result.valid_task_ids.append(tid)
                result.sources.setdefault(tid, []).append(source)
            else:
                if tid not in result.invalid_task_ids:
                    result.invalid_task_ids.append(tid)
                result.sources.setdefault(tid, []).append(source)

    for msg in commit_messages or []:
        _absorb(msg, "commit")
    _absorb(title, "title")
    _absorb(body, "body")

    return result


def find_de_roll_hint(*texts: str | None) -> int | None:
    """Best-effort DE roll number seen in PR text (e.g. 'DE14' or 'DE 20').

    Used only as *evidence* for the admin mapping review — never to award
    points automatically.
    """
    for text in texts:
        if not text:
            continue
        m = _DE_ROLL_RE.search(text)
        if m:
            return int(m.group(1))
    return None
