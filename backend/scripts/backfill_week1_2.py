"""Idempotent historical backfill: Week1_week2.xlsx -> dotset PostgreSQL.

The cohort started before this platform existed, so Weeks 1-2 were tracked in a
manual Excel sheet. This script reconciles that sheet against the DB and, in
--apply mode:

  * fills ``students.discord_username`` from the sheet,
  * adds MISSING ``task_completions`` rows (source='manual') for tasks the sheet
    marks done but GitHub parsing never credited,
  * REMOVES completions the sheet marks pending for sheet-covered students
    (historical ruling 2026-12-05: the sheet is authoritative for Weeks 1-2;
    students absent from the sheet, e.g. DE20, are never touched),
  * records every insert AND removal in ``manual_task_corrections`` +
    ``audit_logs``.

Design guarantees
-----------------
* **Idempotent** — every write is conditional on the current state; re-running
  produces zero changes (UNIQUE(student_id, task_id) is the hard backstop).
* **Read-only by default** — prints the reconciliation report; writes require
  an explicit ``--apply``.
* **Sheet wins for covered history** — Weeks 1-2 conflicts are resolved toward
  the sheet (it is the cohort's official manual record); rows for students not
  in the sheet and all EXP/PR data are never touched. Removals are fully
  audited and reversible via the correction history.
* **Sync-safe** — ``sync_service`` only ADDS completions after checking for an
  existing row, and recomputes projections from the ledgers, so historical
  manual rows survive every future 15-minute sync run.
* **Audited** — every mutation writes an ``audit_logs`` row (actor = the admin
  user, action prefixed ``backfill.``).

Usage (from backend/):
    ..\\.venv\\Scripts\\python.exe scripts\\backfill_week1_2.py            # dry run
    ..\\.venv\\Scripts\\python.exe scripts\\backfill_week1_2.py --apply    # write
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import func, select  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.models import (  # noqa: E402
    AuditLog,
    Cohort,
    CohortStatus,
    ExpTransaction,
    ManualTaskCorrection,
    PullRequest,
    Task,
    TaskCompletion,
    TaskGroup,
    User,
    Week,
    Student,
)
from app.sync_service import SyncService  # noqa: E402

DEFAULT_XLSX = r"C:\Users\HP\Downloads\Telegram Desktop\Week1_week2.xlsx"
REASON = (
    "Historical backfill from Week1_week2.xlsx — pre-platform manual tracker "
    "(Weeks 1-2), reconciled without GitHub evidence"
)

# sheet name -> (curriculum week number, task column count)
SHEETS = {"Week 1 Tasks": (1, 9), "Week 2 Tasks": (2, 7)}


def load_sheet(wb, name: str, n_tasks: int) -> dict[str, dict]:
    """-> {roll: {'name', 'discord', 'done': set[1-based index]}}"""
    ws = wb[name]
    out: dict[str, dict] = {}
    for row in ws.iter_rows(min_row=5, values_only=True):
        roll = row[2]
        if not isinstance(roll, str) or not roll.upper().startswith("DE"):
            continue
        flags = row[4 : 4 + n_tasks]
        out[roll.strip().upper()] = {
            "name": row[1],
            "discord": (row[3] or None),
            "done": {i + 1 for i, f in enumerate(flags) if f == 1},
        }
    return out


def load_workbook_data(path: str) -> dict[int, dict]:
    import openpyxl

    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    try:
        data = {}
        for sheet, (week_no, n_tasks) in SHEETS.items():
            data[week_no] = load_sheet(wb, sheet, n_tasks)
        return data
    finally:
        wb.close()


def curriculum_order(db, cohort_id: int, week_no: int) -> list[Task]:
    rows = db.execute(
        select(Task, TaskGroup.sort_order)
        .join(Week, Week.id == Task.week_id)
        .join(TaskGroup, TaskGroup.id == Task.group_id)
        .where(Week.cohort_id == cohort_id, Week.week_number == week_no)
        .order_by(TaskGroup.sort_order, Task.sort_order)
    ).all()
    return [t for t, _ in rows]


def build_plan(db, sheet_data: dict[int, dict]) -> dict:
    """Compute (without writing) every change the backfill would make."""
    cohort = db.execute(select(Cohort).where(Cohort.status == CohortStatus.active)).scalar_one()
    students = {
        s.roll_no: s
        for s in db.execute(
            select(Student).where(Student.cohort_id == cohort.id)
        ).scalars()
    }

    plan = {
        "cohort": cohort.slug,
        "discord_updates": [],   # (roll, old, new)
        "discord_skipped_no_data": [],
        "completions_to_add": [],    # (roll, task_id_str, task_pk)
        "completions_to_remove": [],  # (roll, task_id_str, task_pk, source)
        "unknown_rolls": [],
        "exp_sanity": {},
        "task_order": {},
    }

    # roster diff
    excel_rolls = set().union(*[set(v) for v in sheet_data.values()])
    plan["unknown_rolls"] = sorted(excel_rolls - set(students))
    plan["db_only_rolls"] = sorted(set(students) - excel_rolls)

    # discord
    for roll, rec in sorted(sheet_data[1].items(), key=lambda kv: (len(kv[0]), kv[0])):
        s = students.get(roll)
        if s is None:
            continue
        new = rec["discord"]
        if new is None:
            plan["discord_skipped_no_data"].append(roll)
        elif (s.discord_username or None) != new:
            plan["discord_updates"].append((roll, s.discord_username, new))

    # task completions per week
    for week_no, xmap in sheet_data.items():
        tasks = curriculum_order(db, cohort.id, week_no)
        expected = SHEETS[f"Week {week_no} Tasks"][1]
        if not tasks:
            raise SystemExit(f"week {week_no}: no curriculum tasks found")
        if len(tasks) != expected:
            raise SystemExit(
                f"week {week_no}: sheet has {expected} task columns but curriculum "
                f"has {len(tasks)} tasks — positional Task N mapping unsafe"
            )
        ordered_ids = [t.task_id for t in tasks]
        plan["task_order"][week_no] = ordered_ids

        done_rows = db.execute(
            select(TaskCompletion, Task.task_id, Student.roll_no, Task.id)
            .join(Task, Task.id == TaskCompletion.task_id)
            .join(Student, Student.id == TaskCompletion.student_id)
            .join(Week, Week.id == Task.week_id)
            .where(Week.cohort_id == cohort.id, Week.week_number == week_no)
        ).all()
        db_done: dict[str, dict[str, tuple[str, int]]] = {}
        for _tc, task_id_str, roll, task_pk in done_rows:
            db_done.setdefault(roll, {})[task_id_str] = (
                _tc.source.value,
                task_pk,
            )

        for roll, rec in sorted(xmap.items(), key=lambda kv: (len(kv[0]), kv[0])):
            s = students.get(roll)
            if s is None:
                continue
            xl_done = {ordered_ids[n - 1] for n in rec["done"]}
            have = db_done.get(roll, {})
            for tid in xl_done:
                if tid not in have:
                    pk = next(t.id for t in tasks if t.task_id == tid)
                    plan["completions_to_add"].append((roll, tid, pk))
            for tid, (src, pk) in have.items():
                if tid not in xl_done:
                    plan["completions_to_remove"].append((roll, tid, pk, src))

    # exp / PR sanity (must remain merged_mapped x 4)
    merged = db.execute(select(func.count(PullRequest.id)).where(PullRequest.merged.is_(True))).scalar()
    mapped = db.execute(
        select(func.count(PullRequest.id)).where(
            PullRequest.merged.is_(True), PullRequest.student_id.is_not(None)
        )
    ).scalar()
    exp_sum = db.execute(select(func.coalesce(func.sum(ExpTransaction.amount), 0))).scalar()
    plan["exp_sanity"] = {
        "merged_prs": merged,
        "mapped_merged": mapped,
        "exp_sum": int(exp_sum),
        "expected": mapped * 4,
        "ok": int(exp_sum) == mapped * 4,
        "total_completions": db.execute(select(func.count(TaskCompletion.id))).scalar(),
    }
    return plan


def print_plan(plan: dict) -> None:
    e = plan["exp_sanity"]
    print("=" * 68)
    print("RECONCILIATION REPORT (read-only)")
    print("=" * 68)
    print(f"cohort: {plan['cohort']}")
    print(f"roster: in Excel only={plan['unknown_rolls']} | in DB only={plan['db_only_rolls']}")
    print(f"\ndiscord updates: {len(plan['discord_updates'])} | no discord in sheet: {plan['discord_skipped_no_data']}")
    for roll, old, new in plan["discord_updates"]:
        print(f"  {roll}: {old!r} -> {new!r}")

    print(f"\ncompletions to ADD (sheet says done, DB lacks): {len(plan['completions_to_add'])}")
    by_roll: dict[str, list[str]] = {}
    for roll, tid, _pk in plan["completions_to_add"]:
        by_roll.setdefault(roll, []).append(tid)
    for roll, tids in sorted(by_roll.items(), key=lambda kv: (len(kv[0]), kv[0])):
        print(f"  {roll}: +{tids}")

    print(f"\ncompletions to REMOVE (DB has, sheet says pending — sheet wins): {len(plan['completions_to_remove'])}")
    for roll, tid, _pk, src in plan["completions_to_remove"]:
        print(f"  {roll}: -{tid} (was source={src})")

    print(f"\nEXP/PR sanity: {e}")
    print(f"curriculum order: {plan['task_order']}")


def apply_plan(db, plan: dict) -> dict:
    actor = db.execute(select(User).where(User.email == "admin@dotset.local")).scalar_one_or_none()
    if actor is None:
        raise SystemExit("admin user admin@dotset.local not found — cannot audit")

    students = {
        s.roll_no: s
        for s in db.execute(select(Student)).scalars()
    }
    applied = {"discord": 0, "completions_added": 0, "completions_removed": 0}

    for roll, old, new in plan["discord_updates"]:
        s = students[roll]
        s.discord_username = new
        db.add(
            AuditLog(
                actor_id=actor.id,
                actor_email=actor.email,
                action="backfill.discord_update",
                entity="students",
                entity_id=str(s.id),
                before_json=json.dumps({"discord_username": old}),
                after_json=json.dumps({"discord_username": new, "source": "Week1_week2.xlsx"}),
            )
        )
        applied["discord"] += 1

    for roll, tid, task_pk in plan["completions_to_add"]:
        s = students[roll]
        # hard idempotency check (also protected by UNIQUE(student_id, task_id))
        exists = db.execute(
            select(TaskCompletion.id).where(
                TaskCompletion.student_id == s.id, TaskCompletion.task_id == task_pk
            )
        ).scalar_one_or_none()
        if exists is not None:
            continue
        db.add(TaskCompletion(student_id=s.id, task_id=task_pk, source="manual"))  # type: ignore[arg-type]
        db.add(
            ManualTaskCorrection(
                student_id=s.id,
                new_task_id=task_pk,
                action="add",
                reason=REASON,
                actor_id=actor.id,
            )
        )
        db.add(
            AuditLog(
                actor_id=actor.id,
                actor_email=actor.email,
                action="backfill.correction_add",
                entity="task_completions",
                entity_id=str(task_pk),
                before_json=json.dumps({"completed": False}),
                after_json=json.dumps(
                    {"student": roll, "task": tid, "reason": REASON, "source": "manual"}
                ),
            )
        )
        applied["completions_added"] += 1

    for roll, tid, task_pk, src in plan["completions_to_remove"]:
        s = students[roll]
        row = db.execute(
            select(TaskCompletion).where(
                TaskCompletion.student_id == s.id, TaskCompletion.task_id == task_pk
            )
        ).scalar_one_or_none()
        if row is None:
            continue  # already removed — idempotent
        reason = f"{REASON}; sheet marks {tid} (week task) PENDING — {src} credit superseded"
        db.delete(row)
        db.add(
            ManualTaskCorrection(
                student_id=s.id,
                old_task_id=task_pk,
                action="remove",
                reason=reason,
                actor_id=actor.id,
            )
        )
        db.add(
            AuditLog(
                actor_id=actor.id,
                actor_email=actor.email,
                action="backfill.correction_remove",
                entity="task_completions",
                entity_id=str(task_pk),
                before_json=json.dumps({"completed": True, "task": tid, "source": src}),
                after_json=json.dumps({"completed": False, "student": roll, "reason": reason}),
            )
        )
        applied["completions_removed"] += 1

    db.commit()
    # rebuild cached projections (exp_total / completed_task_count / rank)
    SyncService(db).recompute_projection()
    return applied


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--xlsx", default=DEFAULT_XLSX)
    ap.add_argument("--apply", action="store_true", help="write changes (default: dry run)")
    args = ap.parse_args()

    sheet_data = load_workbook_data(args.xlsx)
    db = SessionLocal()
    try:
        plan = build_plan(db, sheet_data)
        print_plan(plan)
        if not args.apply:
            print("\nDRY RUN — no writes performed. Re-run with --apply to execute.")
            return 0
        applied = apply_plan(db, plan)
        print(f"\nAPPLIED: {applied}")
        # post-state
        total = db.execute(select(func.count(TaskCompletion.id))).scalar()
        exp = db.execute(select(func.coalesce(func.sum(ExpTransaction.amount), 0))).scalar()
        print(f"post: task_completions={total} exp_sum={exp}")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
