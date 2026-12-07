"""Task declaration parser tests — built from REAL strings observed in the
official repository (Step 1 research)."""

from __future__ import annotations

import pytest

from app.task_parser import extract, extract_from_text, find_de_roll_hint

KNOWN = {
    "G0.1", "G0.2", "G0.3", "G0.4",
    "B1.1", "B1.2", "A1.1", "B2.1", "B2.2",
    "S1.1", "S1.2", "S1.3",
    "P0.1", "P0.2", "P0.3", "P0.4",
    "S3.3", "P12.2", "D10.1",
}


# -- real repository strings ------------------------------------------------


@pytest.mark.parametrize(
    "text,expected",
    [
        # Observed commit messages
        ("G0.1 first commit and setup check", ["G0.1"]),
        ("P0.1 first script with variables and strings", ["P0.1"]),
        ("s1.2 create raw mca table", ["S1.2"]),                      # lowercase
        (" B1.1 write discovery brief", ["B1.1"]),                    # leading space
        ("S1.2 create raw MCA table in bronze", ["S1.2"]),
        ("reviewed P0.2 lists and dictionaries", ["P0.2"]),           # embedded in prose
        ("B1.2 add open questions to discovery brief", ["B1.2"]),
        ("A1.1 draw one page system diagram", ["A1.1"]),
        ("P0.4 functions, main block and an import", ["P0.4"]),
        # Observed PR titles
        ("G0 2 snowflake", ["G0.2"]),                                 # space instead of dot
        ("g0.1 DE14 setup check fixed", ["G0.1"]),                    # DE id embedded
        ("Discovery Brief & Week 1 Tasks - DE5", []),                 # no task id -> queue
        ("DE 20 :Add Snowflake login and first query SQL check", []), # no task id -> queue
        # Noise that must never produce phantom tasks
        ("Merge branch 'week2-work-new' of https://github.com/x/y into week2-work-new", []),
        ("Merge remote-tracking branch 'upstream/main' into week2-work", []),
        ("added comments of this task", []),
        ("fix: restore .gitignore on main", []),
    ],
)
def test_real_repository_strings(text, expected):
    ids, _ = extract_from_text(text)
    assert ids == expected, f"{text!r} -> {ids}, expected {expected}"


def test_standardized_de_task_format():
    """Spec Part 5.1 Approach: 'DE-TASK: W01 | G0.1, G0.2, B1.1'."""
    ids, week = extract_from_text("DE-TASK: W01 | G0.1, G0.2, B1.1")
    assert ids == ["G0.1", "G0.2", "B1.1"]
    assert week == 1


def test_week_prefix_form():
    """Spec Part 5.1 Approach C: 'Week 1 - G0.1, G0.2, B1.1'."""
    ids, week = extract_from_text("Week 1 - G0.1, G0.2, B1.1")
    assert set(ids) == {"G0.1", "G0.2", "B1.1"}
    assert week == 1


def test_multiple_tasks_across_commits():
    """Approach A: separate commits, all credited."""
    result = extract(
        title="Week 1 work",
        commit_messages=[
            "DE-TASK: W01 | G0.1",
            "DE-TASK: W01 | G0.2",
            "DE-TASK: W01 | B1.1",
        ],
        known_task_ids=KNOWN,
    )
    assert set(result.valid_task_ids) == {"G0.1", "G0.2", "B1.1"}
    assert result.has_any_declaration


def test_combined_commit_approach():
    """Approach B: one commit declaring many tasks."""
    result = extract(
        commit_messages=["DE-TASK: W01 | G0.1, G0.2, B1.1"],
        known_task_ids=KNOWN,
    )
    assert set(result.valid_task_ids) == {"G0.1", "G0.2", "B1.1"}


def test_invalid_task_id_is_flagged_not_invented():
    result = extract(title="done Z9.9 and G0.1", known_task_ids=KNOWN)
    assert "G0.1" in result.valid_task_ids
    assert "Z9.9" in result.invalid_task_ids or result.invalid_task_ids  # flagged
    assert "Z9.9" not in result.valid_task_ids


def test_no_declaration_detected():
    result = extract(title="Week2 work", commit_messages=["task_1", "TASK 1"], known_task_ids=KNOWN)
    assert result.valid_task_ids == []
    assert result.invalid_task_ids == []
    assert not result.has_any_declaration


def test_deduplicates_same_task_found_twice():
    result = extract(title="G0.1 setup", commit_messages=["G0.1 setup check"], known_task_ids=KNOWN)
    assert result.valid_task_ids.count("G0.1") == 1


def test_sources_recorded():
    result = extract(title="G0.1 setup", commit_messages=["G0.2 login"], known_task_ids=KNOWN)
    assert "title" in result.sources["G0.1"]
    assert "commit" in result.sources["G0.2"]


def test_high_week_numbers():
    """P12.2 and D10.1 are real Week 11-13 task ids with 2-digit groups."""
    result = extract(title="P12.2 and D10.1 done", known_task_ids=KNOWN)
    assert set(result.valid_task_ids) == {"P12.2", "D10.1"}


def test_find_de_roll_hint():
    assert find_de_roll_hint("g0.1 DE14 setup check fixed") == 14
    assert find_de_roll_hint("DE 20 :Add Snowflake login") == 20
    assert find_de_roll_hint("Discovery Brief - DE5") == 5
    assert find_de_roll_hint("no ids here") is None
