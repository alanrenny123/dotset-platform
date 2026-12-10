# DOTSET — Cohort Operations Platform

GitHub-verified cohort management, performance tracking and leaderboard platform for
Dotset's engineering cohorts. Initial active cohort: **Data Engineering Sprint 1**.

> This is not merely a leaderboard. It is a **cohort operations platform with
> GitHub-based contribution verification** — student registry, curriculum tracking,
> merged-PR verification, EXP ledger, weekly review-lead tooling and audited admin
> operations, all driven by public GitHub data.

## Status

| Step | Scope | Status |
|---|---|---|
| **1** | Understand spec + inspect official repo, architecture, curriculum structure | ✅ **Complete** |
| **2** | Database, backend, student mapping, curriculum extraction, GitHub API integration | ✅ **Complete** |
| **3** | Premium frontend (landing, leaderboard, profiles, dashboards) | ✅ **Complete** |
| **4** | Connect pages to backend; 15-min scheduler, EXP, task tracking, reports | ✅ **Complete** |
| **5** | End-to-end tests on real public GitHub data; fix critical bugs | ✅ **Complete** |

**Live site**: [dotset-platform.vercel.app](https://dotset-platform.vercel.app/) · **Backend**: [dotset-backend.onrender.com](https://dotset-backend.onrender.com)

## Step 1 deliverables

| File | Contents |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Full system architecture: components, 17-table DB design with constraint-enforced business rules, GitHub sync algorithm, task-extraction parser rules, auth/RBAC, API surface, frontend plan, 20-scenario test plan, phases, open decisions |
| [`docs/curriculum.json`](docs/curriculum.json) | **Verified curriculum dataset** extracted verbatim from the official repo: 15 weeks → 44 groups → 118 tasks (IDs, names, descriptions, milestone flags) |
| [`docs/student-mapping-seed.json`](docs/student-mapping-seed.json) | 19-student roster + GitHub username mapping with evidence and confidence levels, plus observed PR statistics |
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | **Full handoff document** — everything needed to continue in a fresh session: commands, credentials, architecture, rules, gotchas, live data state, deployment workflow |
| [`docs/INVIGILATOR_GUIDE.md`](docs/INVIGILATOR_GUIDE.md) | **Invigilator & Reviewer Guide** — plain-English explanation of scoring, Option 1 streaks, all 6 invigilator features, filtered PDF export, and 15-min auto-sync |
| [`docs/dotset-walkthrough.mp4`](docs/dotset-walkthrough.mp4) | **Full-site walkthrough video** demonstrating homepage, leaderboard, student profiles, curriculum, activity, and all 6 admin tabs |

## Step 2 deliverables

| File / area | Contents |
|---|---|
| `backend/app/models.py` | 21-table schema; business rules enforced by `UNIQUE`/`CHECK` constraints, not just code |
| `backend/alembic/` | Migration generated from the models and applied (`alembic upgrade head`) |
| `backend/app/seed.py` | Idempotent import: curriculum (15 weeks/44 groups/118 tasks) + roster (19 students) + bootstrap admin |
| `backend/app/task_parser.py` | Task-declaration extraction tolerant of every format observed in the real repo; unknown IDs are queued, never invented |
| `backend/app/github_client.py` | Rate-limit-aware public REST client (no company credentials; optional dev-owned token) |
| `backend/app/sync_service.py` | Idempotent, incremental, **savepoint-atomic per PR** pipeline: interruption loses nothing and resumes exactly where it stopped |
| `backend/app/scheduler.py` | APScheduler job every 15 minutes, sharing one lock with manual SYNC NOW |
| `backend/app/routers/` | Public API (summary, leaderboard, students, profiles, curriculum, activity) + auth + admin (sync, mapping, verification queue, leaders, corrections, reports, weekly freeze + spot-checks, audit) |
| `backend/tests/` | **143 tests**, all green — parser fixtures from real repo strings, all 6 EXP rules, DB-constraint tests, interruption/resume tests, API + RBAC, PR sanity / deadlines / radar / compliance / verification evidence / freeze + spot-checks |

### Running it

```powershell
docker start dotset-pg                      # PostgreSQL (created once with docker run)
..\.venv\Scripts\python.exe -m alembic upgrade head
..\.venv\Scripts\python.exe -m pytest backend/tests -q     # 143 passed
..\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000   # from backend/
```

Admin login: `admin@dotset.local` / `dotset-admin-change-me` (override with
`ADMIN_EMAIL` / `ADMIN_PASSWORD`, see [`.env.example`](.env.example)).
`POST /api/admin/sync` runs a manual SYNC NOW.

## Step 3 deliverables

| Area | Contents |
|---|---|
| `frontend/src/app/globals.css` | Dark premium design system: glass surfaces, gradient text, grid backdrop, shimmer skeletons, custom scrollbar |
| `frontend/src/app/page.tsx` | Animated landing — scroll-reveal sections, count-up live stats from `/api/summary`, top-3 podium, published EXP rules |
| `frontend/src/app/leaderboard/page.tsx` | Ranked table with overall/weekly scope switcher, per-week selector, published tie-break rule |
| `frontend/src/app/students/[roll]/page.tsx` | Profile: rank badge, EXP counter, weekly EXP chart (Recharts), full PR history, verified task chips, progress bar, **per-week done/pending grid (15 week cards + total pending)** |
| `frontend/src/app/curriculum/page.tsx` | 15 weeks / 44 groups / 118 tasks, optional per-student completion highlighting (`?student=DE3`) |
| `frontend/src/app/activity/page.tsx` | Every PR in the official repo with merge-state filters and pagination |
| `frontend/src/app/admin/page.tsx` | Tabbed operations console: sync status + SYNC NOW, verification queue, student mapping, weekly leaders, reports (CSV export), audit log |
| `frontend/src/lib/format.ts` | Deterministic date formatting (en-GB + UTC) — server/client locale parity, no hydration mismatches |
| `frontend/next.config.ts` | `/api/**` rewrites to the FastAPI backend (same-origin, session cookies work unchanged) |

Next 16 specifics handled: `params`/`searchParams` awaited inside `<Suspense>`
children, `usePathname()` isolated in a Suspense-wrapped `ActiveMarker` leaf
(instant-navigation validation), `"use cache"` for the footer year, and
production `next build` passes with all routes Static/Partial-Prerender.

```powershell
cd frontend
npm run dev            # http://localhost:3000 (proxies /api → 127.0.0.1:8000)
```

## Verified facts about the official repository

- Repo: [`StartwithDot/DATA_ENGINEERING_SPRINT-1`](https://github.com/StartwithDot/DATA_ENGINEERING_SPRINT-1), public, branch `main`.
- Curriculum: **15 weeks, 44 groups, 118 tasks** (`G/B/S/P/D/A` task IDs, e.g. `G0.1`, `S3.5`, `P12.2`).
- Live data: **131 PRs** — 116 merged, 15 closed-not-merge, 0 open, 13 authors (12 students + the org account).
- Task IDs appear in **86 of 131** PR titles; the rest need commit-message parsing or the manual verification queue.
- Student folders are `students/DE1` (no zero padding) — the spec's `DE01` examples do not match reality.
- Merge policy is merge-commit/rebase, **never squash** — contributor authorship is preserved.
- Real roles are richer than the spec: core admins, weekly review lead, **and a 2–4 student platform rotation group**.

## Core business rules (encoded as DB constraints, not just code)

1. `TOTAL_EXP = successfully merged PR count × 4` — regardless of how many tasks a PR declares.
2. Only `state=closed AND merged_at != null` earns EXP. Closed-without-merge earns **0**.
3. A PR pays EXP **at most once** → `UNIQUE(repo_full_name, pr_number)` on `exp_transactions`.
4. A student earns task credit **at most once** → `UNIQUE(student_id, task_id)` on `task_completions`.
5. Task completion, merged-PR count and EXP are **three separate metrics**, never conflated.
6. Never invent task completion — ambiguous declarations go to the verification queue.
7. Rankings derive from EXP with a documented deterministic tie-break; nothing hardcoded.

## Stack

Next.js + TypeScript + Tailwind + Framer Motion + Recharts · FastAPI + Pydantic ·
PostgreSQL + SQLAlchemy + Alembic · GitHub public REST API · APScheduler (15-minute sync).

## Repo layout

```
dotset/
├── docs/                  ← Step 1: architecture + verified data files
├── backend/               ← Step 2: FastAPI, models, migrations, GitHub pipeline, tests
│   ├── app/
│   ├── alembic/
│   └── tests/
├── frontend/              ← Step 3: Next.js app
├── .env.example
└── README.md
```
