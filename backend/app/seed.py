"""Seed the database from the verified Step 1 data files.

  * docs/curriculum.json         -> cohorts, weeks, task_groups, tasks
  * docs/student-mapping-seed.json -> students, folder assignments
  * bootstrap admin user + session signing key check

Idempotent: safe to run repeatedly. Curriculum rows are updated in place if the
source file changes (e.g. re-extraction from the official repo); students are
upserted by roll_no and never deleted.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .models import (
    Cohort,
    CohortStatus,
    EnrollmentStatus,
    Student,
    StudentFolderAssignment,
    Task,
    TaskGroup,
    User,
    UserRole,
    Week,
)
from .security import hash_password

log = logging.getLogger("dotset.seed")

COHORT_SLUG = "de-sprint-1"
COHORT_NAME = "Data Engineering Sprint 1"


def _load_json(path: str | Path) -> dict:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Seed data file not found: {p}")
    with p.open(encoding="utf-8") as fh:
        return json.load(fh)


def seed_cohort_and_curriculum(db: Session) -> Cohort:
    """Import weeks -> groups -> tasks from the extracted curriculum file."""
    data = _load_json(settings.curriculum_file)
    weeks_data = data["weeks"]

    cohort = db.execute(select(Cohort).where(Cohort.slug == COHORT_SLUG)).scalar_one_or_none()
    if cohort is None:
        cohort = Cohort(
            slug=COHORT_SLUG,
            name=COHORT_NAME,
            description=(
                "15-week Data Engineering cohort building the India Company Risk and "
                "Verification Data Platform with Python, SQL, Snowflake, dbt, Airflow, "
                "Great Expectations and Metabase."
            ),
            status=CohortStatus.active,
            repo_owner=settings.github_repo_owner,
            repo_name=settings.github_repo_name,
            duration_weeks=15,
        )
        db.add(cohort)
        db.flush()
        log.info("Created cohort %s", COHORT_SLUG)

    # Future cohorts (spec Part 16) — present but clearly not activated.
    for slug, name in (("ui-ux-engineering", "UI/UX Engineering"), ("rust-engineering", "Rust Engineering")):
        if db.execute(select(Cohort).where(Cohort.slug == slug)).scalar_one_or_none() is None:
            db.add(
                Cohort(
                    slug=slug,
                    name=name,
                    status=CohortStatus.upcoming,
                    description="Upcoming Dotset cohort — not yet activated.",
                )
            )

    task_count = 0
    group_count = 0

    for week_data in weeks_data:
        number = week_data["week_number"]
        week = db.execute(
            select(Week).where(Week.cohort_id == cohort.id, Week.week_number == number)
        ).scalar_one_or_none()
        if week is None:
            week = Week(cohort_id=cohort.id, week_number=number, title=week_data["title"])
            db.add(week)
            db.flush()
        else:
            week.title = week_data["title"]

        for gi, group_data in enumerate(week_data["groups"]):
            group = db.execute(
                select(TaskGroup).where(
                    TaskGroup.week_id == week.id, TaskGroup.name == group_data["name"]
                )
            ).scalar_one_or_none()
            if group is None:
                group = TaskGroup(
                    week_id=week.id,
                    name=group_data["name"],
                    is_milestone=bool(group_data.get("is_milestone")),
                    sort_order=gi,
                )
                db.add(group)
                db.flush()
                group_count += 1
            else:
                group.is_milestone = bool(group_data.get("is_milestone"))
                group.sort_order = gi

            for ti, task_data in enumerate(group_data["tasks"]):
                task = db.execute(
                    select(Task).where(
                        Task.cohort_id == cohort.id, Task.task_id == task_data["task_id"]
                    )
                ).scalar_one_or_none()
                if task is None:
                    task = Task(
                        cohort_id=cohort.id,
                        week_id=week.id,
                        group_id=group.id,
                        task_id=task_data["task_id"],
                        name=task_data["name"],
                        description=task_data.get("description"),
                        sort_order=ti,
                    )
                    db.add(task)
                    task_count += 1
                else:
                    task.week_id = week.id
                    task.group_id = group.id
                    task.name = task_data["name"]
                    task.description = task_data.get("description")
                    task.sort_order = ti

    db.commit()
    log.info(
        "Curriculum seeded: %s new tasks, %s new groups, %s weeks",
        task_count,
        group_count,
        len(weeks_data),
    )
    return cohort


def seed_students(db: Session, cohort: Cohort) -> int:
    """Import the roster with GitHub mapping evidence."""
    data = _load_json(settings.roster_file)
    added = 0

    for entry in data["students"]:
        roll_no = entry["roll_no"]
        student = db.execute(
            select(Student).where(Student.cohort_id == cohort.id, Student.roll_no == roll_no)
        ).scalar_one_or_none()

        github = entry.get("github_username")
        discord = entry.get("discord_username")
        if github:
            # A username already owned by another student must not collide.
            owner = db.execute(
                select(Student).where(
                    Student.cohort_id == cohort.id,
                    Student.github_username == github,
                    Student.roll_no != roll_no,
                )
            ).scalar_one_or_none()
            if owner is not None:
                log.warning(
                    "GitHub username %s already mapped to %s; leaving %s unmapped",
                    github, owner.roll_no, roll_no,
                )
                github = None

        if student is None:
            student = Student(
                cohort_id=cohort.id,
                roll_no=roll_no,
                full_name=entry["full_name"],
                github_username=github,
                discord_username=discord,
                folder_path=f"students/{roll_no}",
                enrollment_status=EnrollmentStatus.enrolled,
                mapping_confidence=entry.get("confidence"),
                mapping_evidence=entry.get("evidence"),
            )
            db.add(student)
            db.flush()
            added += 1
        else:
            student.full_name = entry["full_name"]
            student.mapping_confidence = entry.get("confidence")
            student.mapping_evidence = entry.get("evidence")
            if github:
                student.github_username = github
            if discord:
                student.discord_username = discord
            if not student.folder_path:
                student.folder_path = f"students/{roll_no}"

        # Folder allocation (spec Part 8)
        exists = db.execute(
            select(StudentFolderAssignment).where(
                StudentFolderAssignment.student_id == student.id
            )
        ).scalar_one_or_none()
        if exists is None:
            db.add(
                StudentFolderAssignment(
                    cohort_id=cohort.id,
                    student_id=student.id,
                    folder_path=f"students/{roll_no}",
                )
            )

    db.commit()
    log.info("Students seeded: %s added, %s total", added, len(data["students"]))
    return added


def ensure_admin(db: Session) -> User:
    """Create the bootstrap admin account from environment configuration."""
    admin = db.execute(select(User).where(User.email == settings.admin_email)).scalar_one_or_none()
    if admin is None:
        admin = User(
            email=settings.admin_email,
            password_hash=hash_password(settings.admin_password),
            role=UserRole.admin,
            display_name="DOTSET Administrator",
        )
        db.add(admin)
        db.commit()
        log.info("Bootstrap admin created: %s", settings.admin_email)
    return admin


def seed_all(db: Session) -> dict:
    """Run every seeding step. Idempotent."""
    if len(settings.secret_key) < 32:
        log.warning(
            "SECRET_KEY is shorter than 32 chars — set a strong SECRET_KEY in production."
        )

    cohort = seed_cohort_and_curriculum(db)
    students = seed_students(db, cohort)
    admin = ensure_admin(db)

    task_total = db.execute(select(Task).where(Task.cohort_id == cohort.id)).scalars().all()
    student_total = db.execute(
        select(Student).where(Student.cohort_id == cohort.id)
    ).scalars().all()

    return {
        "cohort": cohort.slug,
        "weeks": len(cohort.weeks),
        "tasks": len(task_total),
        "students": len(student_total),
        "new_students": students,
        "admin_email": admin.email,
    }
