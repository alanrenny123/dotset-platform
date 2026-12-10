# DOTSET — Handoff Document

> End-to-end context for continuing this project in a fresh chat. Read this first; it
> supersedes re-discovery. Last updated: **2026-12-07**.

## 1. Mission & plan status

Build **DOTSET**: a GitHub-verified **cohort operations platform** (not just a leaderboard)
for Dotset's *Data Engineering Sprint 1* cohort, following the user's 5-step plan.

| Step | Scope | Status |
|---|---|---|
| 1 | Understand spec + inspect official repo; architecture, curriculum structure | ✅ Complete |
| 2 | Database, backend, student mapping, curriculum extraction, GitHub API integration | ✅ Complete |
| 3 | Premium frontend (landing, leaderboard, profiles, dashboards) | ✅ Complete |
| 4 | Connect pages to backend; 15-min scheduler, EXP, task tracking, reports | ✅ Complete |
| 5 | End-to-end tests on real public GitHub data; fix critical bugs | ✅ Complete |

## Live Deployment (Production)
- **Frontend (Vercel)**: `https://dotset-platform.vercel.app/` (proxies `/api/**` to Render via `BACKEND_URL`)
- **Backend (Render)**: `https://dotset-backend.onrender.com` (`SYNC_ENABLED=1`, APScheduler 15-min GitHub sync)
- **Database (Neon)**: PostgreSQL project `blue-resonance-95625135` (ap-southeast-1)
- **Keep-Alive (cron-job.org)**: Pings `https://dotset-backend.onrender.com/health` every 10 minutes (`*/10 * * * *`) so Render stays awake for the 15-min scheduler.

### How the Production Workflow Runs Automatically
```text
[Student opens/merges PR on GitHub]
        │
        ▼  (kept awake every 10m by cron-job.org → /health)
[Render Backend: APScheduler runs every 15 min (SYNC_ENABLED=1)]
        │  1. Fetches delta PRs from StartwithDot/DATA_ENGINEERING_SPRINT-1
        │  2. If mapped student + merged + valid task ID in commit/title/body:
        │     → Awards +4 EXP, credits task_completions, updates ranks & Option 1 streaks
        │  3. If missing task ID, unmapped GitHub handle, or Feature 1 sanity flag:
        │     → Queues item in verification_queue for /admin review (never guesses)
        ▼
[Neon PostgreSQL (blue-resonance-95625135)]  ◄── single source of truth
        ▲
        │  /api/** rewrite via BACKEND_URL
[Vercel Next.js 16 (dotset-platform.vercel.app)] ──► Students & Admins (mobile + desktop)
```

- **Zero manual work for normal PRs**: Once students use the standard task ID format in their commit/PR titles, EXP, task completions, streaks, and leaderboard rankings update automatically within 15 minutes.
- **When `/admin` is used**: Only for reviewing flagged/ambiguous items in **Verification queue**, mapping a brand-new student's GitHub handle, setting week deadlines, freezing weekly snapshots, or exporting PDF reports.

- **Spec**: `C:\Users\HP\Desktop\# DOTSET – COHORT MANAGEMENT, PERFO.txt` (1,421 lines).
- Focus: Data Engineering Sprint 1 only. Rust and UI/UX cohorts are future features.
- Hard rules: never require company GitHub credentials/webhooks/admin access — **public REST
  API only**. Never invent curriculum, task IDs, student identities, or historical contributions.
- Step tracker lives in `README.md` (keep it updated).

## 2. Quick start (everything is local)

```powershell
# 1. Database (Docker Desktop must be running)
docker start dotset-pg          # postgres:16-alpine, port 5432

# 2. Backend — http://127.0.0.1:8000   (SYNC_ENABLED=0 disables the 15-min scheduler)
cd C:\Users\HP\Desktop\DOTSET\backend
$env:SYNC_ENABLED='0'
C:\Users\HP\Desktop\DOTSET\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000

# 3. Frontend — http://localhost:3000   (rewrites /api/** → 127.0.0.1:8000)
cd C:\Users\HP\Desktop\DOTSET\frontend
npm run dev

# Tests (162 passing)
cd C:\Users\HP\Desktop\DOTSET\backend
..\.venv\Scripts\python.exe -m pytest tests/ -q     # 162 passed

# Frontend checks
npx tsc --noEmit        # type check
npx next build          # STOP `npm run dev` first — .next contention otherwise
```

- **DB creds**: user/pass/db = `dotset` / `dotset_dev_pw` / `dotset` (separate `dotset_test`
  DB for tests; truncate+reseed per test).
- **Admin login**: `admin@dotset.local` / `dotset-admin-change-me`.
- venv: `C:\Users\HP\Desktop\DOTSET\.venv` (Python 3.15).
- Both servers run as background shells; **they die across environment restarts** — restart
  with the commands above (verified 2026-12-05).

## 3. Repository layout

```
DOTSET/
├── docs/
│   ├── ARCHITECTURE.md          ← Step 1: full architecture, DB design, sync algorithm,
│   │                               parser rules, auth/RBAC, API surface, 20-scenario test plan
│   ├── curriculum.json          ← VERIFIED curriculum: 15 weeks → 44 groups → 118 tasks
│   ├── student-mapping-seed.json← 19-student roster + GitHub usernames (evidence + confidence)
│   └── HANDOFF.md               ← this file
├── backend/                     ← Step 2: FastAPI + SQLAlchemy + Alembic + APScheduler
│   ├── app/{main,models,schemas,db,security,seed,task_parser,github_client,sync_service,scheduler}.py
│   ├── app/routers/{public,auth,admin}.py
│   ├── alembic/                 ← migration applied (alembic upgrade head)
│   └── tests/                   ← 68 tests
├── frontend/                    ← Step 3: Next.js 16.5 + React 19.3 + Tailwind 4 + framer-motion 14 + recharts 3
│   └── src/{app,components,lib}/
└── README.md                    ← 5-step status tracker + deliverables
```

## 4. Data layer (PostgreSQL, 21 tables)

`alembic_version, audit_logs, cohorts, exp_transactions, manual_task_corrections,
pull_request_commits, pull_requests, spot_checks, student_folder_assignments, students,
sync_state, synchronization_logs, task_completions, task_groups, tasks, user_sessions,
users, verification_queue, weekly_leaders, weekly_snapshots, weeks`

Business rules enforced by **constraints, not just code**:
- `exp_transactions`: `UNIQUE(repo_full_name, pr_number)` (pay-once), and
  `CHECK(source = 'historical_backfill' OR amount = 4)` — a PR payout is always a
  flat 4; only an audited baseline row may carry a different amount. `source` is an
  enum (`github_merged` | `historical_backfill`); `repo_full_name`/`pr_number` are
  **nullable** because a baseline has no PR (NULLs do not collide under the UNIQUE).
  Partial index `uq_exp_historical_per_student` = at most ONE baseline per student.
- `task_completions`: `UNIQUE(student_id, task_id)` (no duplicate credit),
  `task_id` FK → RESTRICT.
- `pull_requests`: `UNIQUE(repo_full_name, pr_number)` (idempotent upsert).
- `tasks`: `CHECK(task_id ~ '^[GDBSPAd][0-9]{1,2}\.[0-9]{1,2}$')`.
- `weeks`: `UNIQUE(cohort_id, week_number)`; `task_groups`: unique per (week, name/sort).
- `weekly_snapshots`: `UNIQUE(cohort_id, week_id)` — **a frozen week cannot be
  silently overwritten** (a second freeze is 409, §23).
- `spot_checks`: `UNIQUE(cohort_id, pr_id)` — **the same PR is never sampled
  twice** for a cohort (§23).

Roster: `DE1`–`DE18` + `DE20` (**no DE19**), 19 students. `StartwithDot` org excluded from
scoring; `nagatoai` unmapped (10 merged PRs — **no roll hint in titles, bodies or
commits**, so he is deliberately left in the verification queue; never map without
evidence). 7 students sit at 0 EXP (no verified work at all).

## 5. GitHub integration

- `github_client.py`: public REST, paginated; optional `GITHUB_TOKEN` (never required;
  **no token/gh CLI in this environment → unauthenticated 60 req/hr**).
- Rate limit resets **hourly at :09** (IST). Backfill batches were gated on this.
- `sync_service.py` pipeline: list PRs → upsert → delta (new or merge-state-changed only)
  → fetch commits → resolve student → parse tasks → EXP → queue unknown contributors →
  recompute aggregates. **Savepoint-atomic and resumable** (interrupted runs keep processed
  PRs; test suite proves "every merged PR row has ≥1 commit").
- **Commits are fetched only for merged PRs** (`pull_request_commits` table). 15 unmerged
  closed PR rows have no commits — *by design*, they carry 0 EXP and 0 completions.
  Invariant check must be scoped: `WHERE p.merged AND c.id IS NULL` → currently 0.
- `scheduler.py`: APScheduler every 15 min, gated by `SYNC_ENABLED` env (currently `0`).
- `POST /api/admin/sync` = manual SYNC NOW (same pipeline).
- Task extraction (`task_parser.py`): scans commits → title → body (priority order),
  curriculum letters G B S P D A, merge-commit noise ignored.

## 6. Scoring rules (published in UI)

- **EXP**: only `state=closed AND merged_at != null` pays; **4 EXP per merged PR, once**.
  Plus one audited **historical baseline** per student (`source='historical_backfill'`)
  for Excel-verified work with no attributable PR — **4 EXP per verified task**.
  See §17.
- **Ranking**: EXP desc → earliest last merge → roll no. (`tie_break_rule` string in API).
  The tie-break reads `github_merged` rows only — a baseline has no merge date.
- **Guild streak**: a week counts as completed for a student when `pending == 0`.
  Streak = **consecutive completed weeks counted backwards from the cohort's
  current active week** (`public._current_week()` = highest week with cohort
  activity, at least 1 — shared with `get_summary.current_week`, currently 2):
  walk `current_week → 1`, +1 per completed week, `break` at the first miss
  (W1 done + W2 incomplete → **0**; W1+W2 → 2). Computed dynamically by
  `public._streak_map()` (never hardcoded), exposed as `streak` on `StudentBrief`,
  `StudentProfile` and `LeaderboardRow`.
- Weekly leaderboard scope ranks by tasks completed in the week's curriculum, tie-broken by EXP.
- `current_leader: null` is correct until an admin assigns `weekly_leaders`.

## 7. API surface (33 endpoints, all verified live)

**Public** (`public.py`, no auth): `GET /api/summary`, `/api/cohorts`, `/api/students`
(sort=rank|exp|name|progress, search), **`/api/students/{roll}`** (profile — see §10),
`/api/leaderboard?scope=overall|week&week=N`, `/api/curriculum?student=DE3` (per-task
`completed` flag), `/api/activity/prs` (filters + pagination).

**Auth** (`auth.py`): `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`,
`GET /api/auth/me/dashboard`. Argon2 + server-side sessions (cookie); login/logout write
`audit_logs` rows atomically with session create/revoke.

**Admin** (`admin.py`, 401 without session): `POST /sync`, `GET /sync/status` (includes
`api_calls` per recent run), `GET /students` (Feature 3 activity radar:
`last_activity_at`/`days_since_last_activity`/`activity_status` per student +
`activity_counts`, §20; Feature 4 compliance: `compliant_prs`/
`non_compliant_prs`/`grandfathered_prs`/`compliance_percent` per student +
 top-level `compliance_cutoff_at`, §21), `PUT /students/{id}/mapping`,
`PUT /compliance/cutoff` (§21, audited), `GET /tasks` (internal ids for manual credit), `GET /verification`
(rows now carry **inline PR evidence** — `pr_body`/`pr_html_url`/`merged`/
`merged_at`/`merged_by` + full `commits[]` + `changed_files` + `flags` — all
read from existing rows: **zero extra GitHub calls**, §22), `POST /verification/{id}/resolve`
(`dismiss` | `add_task` | **`reject`** — `reject` requires a non-blank
`reason`/`resolution_note` (400 blank, 422 absent), grants **0 tasks** and
writes an audited `verification.reject` row, §22), `POST|GET /leaders`, `POST /corrections`,
`GET /reports/weekly/{n}` + `/csv` + **`/pdf?filter=all|pending|completed_all|none_completed&scope=this_week|cumulative`**
(landscape A4 ReportLab PDF; `this_week` uses Week N, `cumulative` covers Weeks 1..N;
`completed_any` kept as a legacy alias; Discord handles, per-week/cumulative
`pending_task_ids` and an Excel-style grid); rows carry `on_time_count`/`late_count`,
§19, and `activity_status`/`days_since_last_activity` + `Activity,Days Idle`
CSV columns (§20), **`POST /reports/weekly/{n}/freeze`** + **`GET
/reports/weekly/{n}/snapshot`** (§23 — immutable standings copy; 409 when
already frozen; snapshot read is lead+admin, freeze is admin-only),
**`POST /spot-checks/sample`** + **`GET /spot-checks`** + **`POST
/spot-checks/{id}/review`** (§23 — random merged-PR sampling, `count`
clamped 1..10, mapped students preferred, verdicts `passed`/`flagged`
(flagged needs a non-blank note -> 400); sample/review admin-only, list
lead+admin; all three audited), `GET /weeks` + `PUT /weeks/{n}/deadline` (§19, audited),
`GET /audit` (returns `{entries:[...]}` with
`actor`/`entity`/`after`), `POST /users`.

## 8. Frontend map (Next.js App Router, `src/`)

| Route | Contents |
|---|---|
| `/` | "Physics Playground" landing: framed 2D rigid-body arena hero (`PhysicsHeroArena` - draggable **DOTSET** blocks + fact chips, Shake/Reset, drop-in), count-up `/api/summary` stats, butter **marquee band**, top-3 podium cards (butter spotlight leader with grape `#1 Leader` pill, tilted cream runner-ups, PR/task/streak chips), EXP/Option-1 rules as a self-contained **RuleDeck** (foil booster pack tears open into a 3-card deck; swipe to flip/collect each rule card in 3D, collected cards land in an 8-slot binder, seal-the-pack reset), capability grid with six looping **`CapabilityVignette`** scenes |
| `/leaderboard` | Overall/Weekly scope + week selector, rank medals, LEADER/CHASING/PODIUM badges |
| `/students/[roll]` | Profile: rank badge, EXP counter, weekly EXP chart, PR history, task chips, **per-week done/pending grid (§10)**, format-compliance pill when `compliance_percent !== null` (§21) |
| `/curriculum` | 15 weeks/44 groups/118 tasks, `?student=DE3` completion highlighting |
| `/activity` | All PRs, merge-state filters, pagination |
| `/login` | Admin sign-in → `/admin` |
| `/admin` | 6 tabs: SyncPanel, VerificationPanel (**Inspect Evidence** drawer + **Reject Claim** with required reason & quick-reason chips, §22; task picker), StudentsPanel (**Activity Radar** strip + status filter pills + badges, §20; **Format Compliance Cutoff** set/clear + Compliance column, §21), LeadersPanel, ReportsPanel (week-deadline editor, On-Time/Late + Activity columns, **Export Report (PDF)** modal with in-modal week selector + this-week/cumulative scope pills (`all`, `pending`, `completed_all`, `none_completed`), CSV summary export, **Freeze Week Snapshot** button + **Live / Frozen** standings toggle with `Frozen at …` UTC badge, §23; **Random Spot-Check Sampling** section — `Sample 3 PRs`, per-PR status badges + Pass/Flag controls with required flag note, §23), AuditPanel |

Components: `Navbar`, `Footer`, `Reveal`, `CountUp`, `ProgressBar`, `RankBadge`, `StreakBadge`,
`PhysicsHeroArena` (client leaf, hand-rolled impulse solver — no physics lib),
`CapabilityVignettes` (client leaf, Framer Motion loops, `prefers-reduced-motion` aware),
`Skeleton`, `LeaderboardTable`, `WeeklyProgressGrid`, `Charts` (ExpChart/PrHistoryList), `ActiveMarker`.
Libs: `src/lib/api.ts` (typed `serverFetch`), `src/lib/format.ts` (en-GB + UTC date helpers).
Styling: `globals.css` holds the warm-paper sticker system (ink outlines, hard offset shadows,
tomato/butter/mint/sky/grape accents, `@theme inline` palette remap of the old dark scales).

## 9. Next.js 16 / Tailwind 4 gotchas (already fixed — do not regress)

1. **Cache Components enabled** — prerender fails on unstable `new Date()` in server
   components → Footer year uses `"use cache"`.
2. **Dates**: Node renders `12/4/2026`, browser `4/12/2026` → hydration mismatch. Always use
   `src/lib/format.ts` (pinned `en-GB` + `timeZone: "UTC"`). Never `toLocaleString()` raw.
3. **`params`/`searchParams`** must be awaited **inside `<Suspense>` children** (students,
   curriculum, activity pages), else prerender blocks.
4. **`usePathname()`** only inside the Suspense-wrapped `ActiveMarker` leaf (renders
   `[data-active]` span); never in Navbar/layout.
5. **Tailwind bug**: `group-has-[data-active]:text-white` compiles to
   `:has(:is(data-active))` (type selector, never matches). Active-nav styling is plain CSS
   in `globals.css`: `.nav-link:has([data-active])` (+ `--boxed` variant) — unlayered, beats
   layered utilities.
6. `npx next build` must be validated after structural changes — last full run: exit 0,
   10/10 pages, all routes Static/Partial-Prerender.
7. **Sticker system & cascade layers** — raw tokens (`--ink`, `--paper`, `--card`, `--rule`, …)
   live in `:root`; `.sticker-card` / `.sticker-btn` / `.sticker-lift` / `.glass` are unlayered
   on purpose so they beat Tailwind utilities. Keep `* { border-color: var(--border) }` inside
   `@layer base` — unlayered it overrides every `border-ink` utility (borders silently go beige).
   Fonts: `next/font/google` Bricolage Grotesque / Figtree / JetBrains Mono →
   `--font-bricolage` / `--font-figtree` / `--font-jetbrains` (no CDN).
8. **Homepage motion** — the butter marquee uses two identical copies in
   `.marquee-track` (`translateX(0 → -50%)`, 40 s, pauses on `.marquee-band:hover`);
   card tilts use the individual `rotate` property (`.tilt-l` / `.tilt-r`) so they
   never fight `.sticker-lift`'s `transform`. The How-It-Works cards use the stronger
   reference angles `.tilt-a` (-1.5°) / `.tilt-b` (+1.2°) / `.tilt-c` (-1.2°), an 8px
   colored top band and a centered row of chunky mono stat pills under the heading.
   The number badges and the champion rank medal use the small `animate-bob` loop
   with staggered delays (there is no crown animation any more — the crown lives in
   the static grape “#1 Leader” pill on the spotlight card).
   The published-rules board (`RuleDeck`) starts as a sealed foil pack. Tearing
   it opens a 3-card deck: face-down cards flip with drag-tracked 3D rotation
   (tap or Enter also flips), and a face-up card swiped away flies off to the
   binder. Mouse position drives the pack/card tilt and foil glare. All of that
   is pointer-event driven (no libraries) and `prefers-reduced-motion` cuts the
   tear, deal, flip and fly transitions to near-zero. Capability vignettes are
   decorative (`aria-hidden`).

## 10. Latest feature (2026-12-05): per-week done/pending per student

User request: *"for every student the no. of pending tasks by week — e.g. week 1 how many
done, how many pending — plus total pending."*

- **Backend**: new `WeekProgress` schema (`week_number, title, total, completed, pending,
  percent`) added to `StudentProfile.week_progress` in `backend/app/schemas.py`; computed in
  `public.py::get_student` via one grouped query: `Week` ⟕ `Task` ⟕ outer-join
  `TaskCompletion` (on task **and** student) — safe because of `uq_completion_student_task`.
- **Frontend**: `WeekProgress` interface in `lib/api.ts`; new section on
  `students/[roll]/page.tsx` — grid of 15 week cards (done ✓ emerald / pending ✗ amber +
  `ProgressBar`), section header shows total pending (`16 done · 102 pending overall`).
- **Verified**: 68/68 backend tests, `tsc` OK, live API cross-checks (sum of weekly
  done == `completed_task_ids`, sum of pending == `remaining_tasks`, per-week math exact)
  for DE3/DE1/DE18/DE20; browser render 0 console errors; screenshot QA passed.

## 11. Live data state (after final backfill, 2026-12-04 05:40 UTC)

- Sync `status=success`: `prs_scanned=131`, final `new_prs=20`, `api_calls=21`, no errors.
- **131 PR rows total · 116 merged · 105 mapped-merged × 4 = 420 EXP** (exact match).
  Unmapped merged: `nagatoai` (10) + `StartwithDot` (1) = 11 → excluded from EXP.
- Plus **DE4 baseline 60 EXP** → **total 480 EXP** (see §17).
- 162 verified task completions · 28 items awaiting verification · 239 commit rows.
- Leaderboard (19 rows, desc, 12 non-zero): DE1 Nidhin 72 → DE3 Alan 68 → **DE4 Vaisakh 60**
  → DE8 Blesson 52 → DE5 Bilin 44 → DE14 Ajay 36 = DE16 Shahid 36 → DE6 trash 32 →
  DE15 leo 28 → DE2 24 → DE10 20 → DE20 8 → seven students at 0.
- Streak (consecutive rule): **DE3, DE8, DE14, DE16 = 2**; all other 15 students
  = 0 — W1-only students break at current week 2 (matches the Excel Guild Streak
  rule). `summary.current_week` now reports 2 (shared `_current_week()` helper;
  its old "week with most completions" query returned 1).
- `sync_state.last_success_at` set, `last_error` NULL.

## 12. Automations

- `aut_23f5b307a001YyA56qJhYtw89f` "Resume DOTSET GitHub backfill" — **fired and complete**
  (final 20 PRs ingested). No other active automations.

## 13. Remaining work

**Step 4** (much is already built; what's left):
- Run backend with `SYNC_ENABLED=1` and verify the 15-min scheduler loop end-to-end over time
  (state transitions, `next_run_at`, no duplicate EXP).
- Exercise admin flows live: verification resolve → task credit, mapping set, weekly leader
  assign (makes `current_leader` non-null), corrections, weekly report + CSV download.
- Confirm reports/audit contents after sustained scheduler activity.

**Step 5**:
- End-to-end tests against real public GitHub data (rate-limit-aware), critical-bug sweep.
- Possible nice-to-haves: week_progress on other views, missing DE19 handling, token for
  higher GitHub quota.

## 14. Environment quirks (learned the hard way)

- **PowerShell inline `python -c "…"` breaks on nested quotes** → write a temp `.py` under
  `C:\Users\HP\AppData\Local\Temp\opencode\` and run it (with `sys.path.insert` for
  `backend/` imports).
- Browser tabs **do not survive session restarts** — open a new one with
  `browser.tabs.open({ url })`; never reuse an old `tab_…` id.
- Background shells (`sh_…`) for uvicorn/npm die on environment restart — check
  `Get-NetTCPConnection -LocalPort 8000/3000` before debugging "site is down".
- Docker Desktop may not be running: start
  `C:\Program Files\Docker\Docker\Docker Desktop.exe`, wait for the engine, then
  `docker start dotset-pg`.

## 15. Historical Excel backfill (2026-12-05)

Source: `C:\Users\HP\Downloads\Telegram Desktop\Week1_week2.xlsx` (18 students,
Week 1 = 9 tasks, Week 2 = 7 tasks, positional Task N ↔ curriculum order).
Script: **`backend/scripts/backfill_week1_2.py`** (dry-run default, `--apply` to write).

- Applied: **16 `students.discord_username` fills** + **22 missing `task_completions`**
  (`source='manual'`, `pr_id=NULL`) → 141 → 163, then **1 removal** → final **162**;
  every change has a `manual_task_corrections` row + `audit_logs` (`backfill.*`,
  actor admin): 16 discord_update, 22 correction_add, 1 correction_remove.
- Completions added: DE4 +15 (no GitHub mapping, was 0), DE14 +3, DE1 +1,
  DE2 +1, DE15 +2.
- **Conflict ruling (user, 2026-12-05): the sheet is authoritative for Weeks 1-2.**
  DE15/leo had `P0.1` auto-credited by merged PR #90 (commit "P0.1 first script…")
  while the sheet marks T4 pending → **removed** with full audit; leo now shows
  W2 5/7 = 2 pending (`T4, T7`), matching the Combined Report. Students absent
  from the sheet (DE20) are never touched.
- Untouched: EXP **420 = 105 mapped merged × 4**, no PR rows created/deleted.
  DE20 not in sheet → left alone (his 2 auto completions remain).
- Verification queue: **0 items resolvable from the sheet** (it has Discord IDs,
  not GitHub logins, and no PR↔task evidence) → 28 pending items unchanged.
- Idempotent (re-run = 0 changes) and sync-safe: `sync_service` only processes
  new/merge-state-changed PRs (PR #90 is past the delta window, so its credit
  cannot come back) and recomputes projections from ledgers.
- Verified: 68/68 pytest, `tsc` OK, live API (summary **162**/420/116; W1=101
  incl. DE20's 2, **W2=61 = sheet exactly**; `week_progress` exact for all 18
  rolls), browser 0 console errors.

## 16. Interactive weekly task status (2026-12-05)

`GET /api/students/{roll}` → each `week_progress` entry now embeds `tasks`:
list of `{task_id, name, is_milestone, completed}` in curriculum order, from
ONE left-join query in `public.py::get_student` (no N+1); `total/completed/
pending/percent` math unchanged and derived from the same list. Test:
`test_student_week_progress_breakdown_matches_profile` reconciles the lists
against `completed_task_ids` + `remaining_tasks` (note: it must call
`SyncService(db).recompute_projection()` after inserting completions, or the
cached `remaining_tasks` won't match — see §5).

Frontend: `frontend/src/components/WeeklyProgressGrid.tsx` (`"use client"`)
renders the 15-week grid; each week is a `<button aria-expanded aria-controls>`
that opens a framer-motion panel below the grid — Pending tasks first (amber,
`!`), then Completed (emerald ✓), each with `task_id`, name, milestone badge.
Page stays a Server Component (props serialized across the RSC boundary).
Guard: component tolerates `tasks` being undefined (stale backend responses).

Gotcha found during QA: the backend **must be restarted** after changing
`schemas.py`/`routers` — a stale uvicorn serving old JSON crashes the new
frontend on missing fields. Restart: kill :8000, then
`..\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000` (SYNC_ENABLED=0).

## 17. Historical baseline EXP + guild streak (2026-12-05)

Migration `3f1a9c2b7d41_historical_exp_source` adds `exp_transactions.source`
(enum `github_merged` | `historical_backfill`, server default `github_merged`),
makes `repo_full_name`/`pr_number` nullable, relaxes the flat-4 CHECK to
`source = 'historical_backfill' OR amount = 4`, and adds the partial unique
`uq_exp_historical_per_student` (one baseline row per student). PR rows keep
`UNIQUE(repo_full_name, pr_number)` + `amount = 4` exactly as before.

**Baseline EXP** — `backend/scripts/backfill_historical_exp.py`
(dry-run default, `--apply`, idempotent): pays **4 EXP per Excel-verified
completed task** to any student with completions but zero `github_merged` EXP.
Applied once: **DE4 = 15 tasks → 60 EXP** (total 420 → 480, DE4 rank 3).
Students with PR payouts or 0 completions are skipped; DE20 never touched.
Writes `audit_logs` (`backfill.historical_exp`, actor `admin@dotset.local`)
then `recompute_projection()`. **No `pull_requests` rows are fabricated.**
`merged_pr_count` still counts PRs only (filters `source=github_merged`), so
DE4 shows 60 EXP / 0 merged PRs / 15 tasks. Future syncs award +4 per new
merged PR on top of the baseline with no double-counting.

**Guild streak** — `public._streak_map(db, cohort)`: a week counts as
completed for a student when they have 0 pending tasks in it
(`completed_count >= total`); streak = **consecutive completed weeks counted
backwards from the cohort's current active week** — `public._current_week()`
= highest week with any cohort task completion, at least 1 (currently 2).
Walk `current_week → 1`, +1 per completed week, `break` at the first
incomplete week: W1 done + W2 incomplete → 0; W1+W2 → 2; at current week 3,
W1+W3 done but W2 missing → 1, and → 3 once W2 catches up.
`_current_week()` is shared with `get_summary` — its `current_week` previously
used a "week with most completions" query that returned 1 for live data; both
endpoints now report 2. Returned as `streak` on `StudentBrief`,
`StudentProfile` (both `student.streak` and top-level) and `LeaderboardRow`
(week + overall scope). Live values: **DE3/DE8/DE14/DE16 = 2; all other 15
students = 0**.

Frontend: `components/StreakBadge.tsx` (`🔥 N wk streak` amber when >0, muted
`○ 0 wk streak` when 0) rendered on the profile header, the
`WeeklyProgressGrid` header (`streak` prop, defaults 0) and each
`LeaderboardTable` student cell; `lib/api.ts` interfaces gained `streak`.
Leaderboard hero copy now mentions the audited baseline.

Verified: `alembic upgrade head` OK · **85 pytest passed** at this point (16 new in
`tests/test_historical_exp_and_streak.py`, incl. gap/catch-up + current-week
consistency; suite now **100** — §18) · `tsc --noEmit` 0 · `next build` exit 0 · live
`/api/summary` `current_week=2`, `/api/leaderboard`,
`/api/students/DE1|DE3|DE4` correct (DE1=0, DE3=2, DE4=0 streak with 60 EXP
unchanged) · browser: leaderboard + DE1 render badges/tooltips, 0 console
errors.

## 18. Folder-ownership & PR sanity checks — anti-EXP farming (2026-12-05)

Invigilators can spot suspicious PRs **without** spending rate limit on
history and **without** touching earned data. Flags are advisory: EXP, task
credit, `exp_transactions` (incl. the historical backfill), existing queue
rows and `WeeklyProgressGrid`/streak logic are never altered by a flag.

**GitHub client** — `github_client.PRFile` (path/additions/deletions/changes)
+ `GitHubClient.get_pr_files(number)` = `GET .../pulls/{n}/files` through the
existing `_paginate`/`_get`, so 403/429 raise the usual `RateLimitError` and
5xx/404 raise `GitHubUnavailable`.

**When files are fetched** (`sync_service.SyncService._evaluate_sanity`) —
only for a **merged PR with a mapped student** that is newly discovered or
newly merged (`already_merged` False) **and** never evaluated
(`pull_requests.flags IS NULL`). The 131 historical PRs keep `flags IS NULL`
forever and are never refetched (live verified: `flags_null=131/131`). A
`RateLimitError` propagates to `_sync`, which rolls that PR back to its
savepoint exactly like the commit fetch (EXP/credit retried next run); any
other `GitHubError` rolls back only that PR and the run continues.

**The three flags** — pure function `sync_service.compute_sanity_flags(...)`:

| Flag | Rule |
|---|---|
| `outside_student_folder` | touches another student's `students/DE*/` folder, **or** zero files inside own `students/{roll_no}/` (segment compared exactly — `DE1` ≠ `DE10`, case-insensitive) |
| `trivial_diff` | `additions + deletions <= 2` summed over all changed files |
| `duplicate_task_or_burst` | every declared task id already credited by an earlier PR (manual credit counts; this PR's own credit excluded) **or** another merged PR of the same student within ±10 min whose declared set overlaps / this PR adds no new tasks (empty declaration counts as "no new tasks") |

Flagged PRs get **one** `verification_queue` row `kind='pr_sanity'`
(`payload` = comma-joined flag ids), duplicate-safe via the existing
`(pr_id, kind, payload)` UNIQUE + `_enqueue`. Results live on the PR row:
`pull_requests.flags` (NULL = never evaluated, `[]` = clean, `[...]` = flagged)
and `pull_requests.changed_files` (`[{path, additions, deletions, changes}]`).

**API / UI** — `GET /api/admin/verification` exposes `flags` +
`changed_files` (`schemas.VerificationItem` + new `ChangedFile`);
`VerificationPanel.tsx` renders rose warning badges (`Outside Folder` ·
`Trivial Diff` · `Duplicate/Burst`, from `FLAG_LABEL`), a mono
`+a −d · n files — paths` summary (pure string math, hydration-safe like
`src/lib/format.ts`) and intro copy stating flags are advisory;
`lib/api.ts` gained `ChangedFile` + the two `VerificationItem` fields.

**Migration** — `c5a8d2f91e07_pr_sanity_flags` (revises `3f1a9c2b7d41`):
`ALTER TYPE queue_kind ADD VALUE 'pr_sanity'` inside an `autocommit_block`
(enum ADD cannot share a transaction with its use on every PG version) plus
two nullable JSON columns on `pull_requests`. No data migration; no existing
constraint, EXP row or queue row touched.

Verified: `alembic upgrade head` → `c5a8d2f91e07 (head)` · **100 pytest
passed** at this point (15 new in `tests/test_pr_sanity.py`: own-folder clean, cross-folder,
zero-own-files, DE1-vs-DE10, trivial diff, duplicate task, burst ±10 min,
no-over-flag for distinct rapid work, idempotent re-sync = 1 file fetch ever,
historical PR never inspected, rate-limit rollback+resume, admin API
flags/changed_files, pure-rule edge cases; suite now **105** — §19) · `tsc --noEmit` 0 · `next build`
exit 0 · live: `/api/summary` `current_week=2`, total EXP **480**
(105 `github_merged` + 1 `historical_backfill`), DE4=60 / DE20=8, streaks
unchanged (DE3/DE8/DE14/DE16=2, rest 0), 131/131 PRs `flags NULL`,
0 `pr_sanity` rows · admin API: anonymous 401 / admin 200 with `flags` +
`changed_files` · browser: login → admin verification queue + leaderboard
render, 0 console errors.

## 19. Week deadlines & on-time vs late tracking (2026-12-05)

Advisory punctuality metric (Feature 2). **Never** alters EXP, task credit
or the Option 1 streak rule — a week still counts as completed when
`pending == 0`, regardless of when its tasks were done.

**Model / migration** — `weeks.due_date` (`DateTime(timezone=True)`,
nullable); migration `d6e7f8a9b0c1_week_due_dates` (revises `c5a8d2f91e07`).
All existing weeks are `NULL` = "no deadline", which is the state the API
and UI understand natively (live-verified: `non_null=0`).

**Rule** — pure `app/punctuality.py::classify_timeliness(completed_at,
due_date)`: no deadline → `no_deadline`; `completed_at <= due_date`
(**inclusive** boundary; both sides normalized to UTC — naive admin input is
read as UTC) → `on_time`; else `late`. `completed_at` =
`task_completions.verified_at` (the credit timestamp; sync, corrections and
manual credit all set it).

**Public API** — `WeekProgress` gained `due_date`/`on_time`/`late`;
`WeekTask` gained `completed_at`/`timeliness` (`null` while pending). Served
by the *same single query* in `public.get_student` (`Week.due_date` +
`verified_at` ride along — still no N+1).

**Admin API** —
- `GET /api/admin/weeks` (lead+): `{week_number, title, due_date}` × 15.
- `PUT /api/admin/weeks/{n}/deadline` (admin): body `{due_date: ISO|null}`
  (null clears); naive `datetime-local` strings pinned to UTC; writes an
  `audit_logs` row (`action="week.deadline.update"`, `entity="weeks"`,
  before/after JSON) atomically with the update.
- `GET /reports/weekly/{n}` rows gained `on_time_count`/`late_count` (one
  extra query bucketing the week's completions) + top-level `due_date`;
  `/csv` gained `On-Time,Late` columns (appended after `EXP`).

**Frontend** (all dates through `src/lib/format.ts` — en-GB + UTC, no
hydration mismatch):
- `WeeklyProgressGrid.tsx` — `⏱ due <formatDateTime>` line on the week card,
  `due` / `N on-time` / `N late` chips in the detail header, emerald
  **on-time** / orange **late** badges + `Completed <formatDateTime>` line on
  completed task rows. Every deadline element renders only when
  `w.due_date !== null` (and `late` chip only when `late > 0`), so a null
  deadline hides the UI completely.
- `ReportsPanel.tsx` — "Week deadlines & punctuality" card: week selector,
  current deadline, `datetime-local` editor with **Set deadline** / **Clear**
  (both PUT then re-fetch weeks + report — the UI never mutates locally),
  plus the weekly report table with **On-Time** / **Late** columns.
- `lib/api.ts` — `WeekTask`/`WeekProgress` extended; new `AdminWeek`,
  `StudentReportRow`, `WeeklyReport`.

**Tests** — `tests/test_week_deadlines.py` (5): set/clear + audit trail +
RBAC/404; on_time / late / boundary-inclusive / no_deadline classification
incl. revert-on-clear; weekly report counts + CSV header; advisory invariance
(summary, leaderboard EXP+streaks and profile numbers byte-identical across
deadline writes).

Verified: `alembic upgrade head` → `d6e7f8a9b0c1 (head)` · **105 pytest
passed** at this point (100 preserved + 5 new; suite now **112** — §20) · `tsc --noEmit` 0 · `next build` exit 0 ·
live API: invariants unchanged (total **480** EXP, `current_week=2`,
`completed=162`, DE4=60/0 merged, DE20=8, streaks DE3/DE8/DE14/DE16=2 rest 0);
round-trip past-due → `late=9 on_time=0`, future-due → `on_time=9 late=0`,
clear → all `no_deadline`, `weeks non_null=0`, 5 `week.deadline.update` audit
rows, anonymous 401 · browser: profile shows `Completed …` lines with deadline
UI hidden, admin editor Set→"20 Dec 2026, 23:59"→Clear round-trip, report
table On-Time/Late live, leaderboard — **0 console errors**.

## 20. Inactivity / "silent dropout" radar (2026-12-05)

Advisory invigilator radar computed **purely from existing PostgreSQL rows —
zero extra GitHub API calls**. Never touches EXP, streaks or deadlines.

**Rule** — pure `app/activity.py`:
- `last_activity_at` per student = **max**(merged `pull_requests.merged_at`,
  `task_completions.verified_at`): two grouped queries, no N+1, no network.
  `MAX` skips NULLs so unmerged PRs never pollute it. Students such as **DE4**
  (`github_username = NULL` + backfilled completions) therefore show real
  activity instead of looking dropped out — live-verified `active, 0d idle`.
- `classify_activity(username, last_activity_at, now)` →
  `(days_since_last_activity, activity_status)`:
  - `no activity at all` → `unmapped` when `github_username is None`,
    `at_risk` when mapped but silent
  - idle days (floor of elapsed UTC days, future timestamps clamp to 0):
    `<= 7` → **active**, `8..14` → **slowing**, `> 14` → **at_risk**

**API** (no new endpoints — fields ride on existing ones):
- `GET /api/admin/students` (admin): each row gained `last_activity_at`,
  `days_since_last_activity`, `activity_status`; response gained top-level
  `activity_counts` `{active, slowing, at_risk, unmapped}` (sums to cohort
  size).
- `GET /api/admin/reports/weekly/{n}` rows gained the same two computed
  fields; `/csv` gained `Activity,Days Idle` columns (after `Late`).

**Frontend** (dates via `src/lib/format.ts`, en-GB + UTC):
- `lib/api.ts` — `ActivityStatus` type, `AdminStudent`/`AdminStudentsResponse`
  (with `activity_counts`), `StudentReportRow` extended.
- `StudentsPanel.tsx` — 4-tile **Activity Radar** summary strip (Active /
  Slowing / At-Risk / Unmapped with colour dots + counts), filter pills
  `All | At-Risk | Slowing | Active | Unmapped` (with per-status counts),
  and per-row colour-coded status badge + `Nd idle · <formatDate last_activity>`
  (or "no recorded activity"). Local filter state only — server stays source
  of truth.
- `ReportsPanel.tsx` — weekly report table gained an **Activity** column
  (status colour + idle days, `—` when never active).

**Tests** — `tests/test_activity_radar.py` (7): pure boundaries (7/8/14/15d,
mapped-vs-unmapped with no activity, DE4-style no-username-with-activity,
future-timestamp clamp); admin endpoint baseline counts (11 at_risk + 8
unmapped on fresh seed) and radar after fixture PRs/credits; **DE4
task-completion-only → active**; latest-of-PR-vs-credit wins both directions;
read-only invariance (summary + leaderboard identical across radar reads);
weekly report fields + CSV `Activity,Days Idle` header and row suffixes.

Verified: **112 pytest passed** at this point (105 preserved + 7 new; suite now
**121** — §21) · `tsc --noEmit` 0 ·
`next build` exit 0 (all routes Static/PPR) · live API: invariants unchanged
(total **480** EXP, `current_week=2`, `completed=162`, DE4=60/0 merged,
DE20=8, streaks DE3/DE8/DE14/DE16=2 rest 0), `activity_counts`
`{active:12, slowing:0, at_risk:0, unmapped:7}` with **DE4 `active, 0d`**
from backfilled completions, report rows + CSV `…,Activity,Days Idle`
(`DE4,…,active,0`), anonymous `GET /api/admin/students` → **401** ·
browser: Students tab radar strip 12/0/0/7 + pills + badges
(`DE4 ACTIVE · 0d idle · 05 Dec 2026`), Unmapped filter → exactly the 7
silent username-less students, Reports tab `ACTIVITY` column live —
**0 console errors**.

## 21. Post-launch commit/PR format compliance tracker (2026-12-05)

Advisory tracker for *who follows the standard task-declaration format after
launch* — **without ever penalizing pre-launch historical PRs**. Pure DB
(`pull_requests` + `pull_request_commits` vs curriculum ids): zero extra
GitHub API calls; never touches EXP, streaks, deadlines or the radar.

**Model / migration** — `cohorts.compliance_cutoff_at` (nullable
`timestamptz`); migration `e7f8a9b0c1d2_cohort_compliance_cutoff` (revises
`d6e7f8a9b0c1`). `NULL` = tracking disabled: **every** merged PR is
grandfathered (the seeded/live default — verified `cutoff=None`).

**Rule** — pure `app/compliance.py` (reuses `task_parser.extract`):
- **Grandfathering** — no cutoff, or `merged_at < cutoff` (strictly), or
  unknown `merged_at` → `grandfathered_prs`, excluded from scoring. Boundary
  inclusive: `merged_at == cutoff` **is** scored.
- **Post-cutoff** — a mapped merged PR is *compliant* when its **title or
  non-merge commit messages** declare ≥1 **valid cohort task id**
  (`task_parser` validated against the curriculum; merge/revert boilerplate
  filtered first via new public `task_parser.is_merge_noise`, body not
  scanned); otherwise *non-compliant*. Unmapped PRs (`student_id IS NULL`)
  never enter anyone's counts.
- `compliance_percent = compliant / (compliant + non_compliant) * 100`
  (1 dp) — `None` while the denominator is 0. `compliance_map(db, cohort)`
  = 3 queries total, classification in Python (no N+1).

**API** — `PUT /api/admin/compliance/cutoff` (admin): body
`{compliance_cutoff_at: ISO|null}` (null clears), naive `datetime-local`
pinned to UTC, writes `audit_logs` (`compliance.cutoff.update`, entity
`cohorts`, before/after JSON) atomically. `GET /api/admin/students` rows
gained `compliant_prs`/`non_compliant_prs`/`grandfathered_prs`/
`compliance_percent` + top-level `compliance_cutoff_at`;
`GET /api/students/{roll}` profile gained `compliant_prs`/
`non_compliant_prs`/`compliance_percent`.

**Frontend** (dates via `src/lib/format.ts`):
- `StudentsPanel.tsx` — "Format compliance cutoff" control (current value via
  `formatDateTime`, `datetime-local` editor, **Set cutoff** / **Clear**,
  always re-fetches from server) + **Compliance** column: emerald/amber `%`
  badge with `N✓ N✗ scored` when post-cutoff PRs exist, slate
  **Grandfathered** badge when only pre-cutoff PRs exist, `—` when none.
- `students/[roll]/page.tsx` — subtle format-compliance pill under the stats
  grid, rendered **only** when `compliance_percent !== null`.
- `lib/api.ts` — `AdminStudent` compliance fields, `AdminStudentsResponse.
  compliance_cutoff_at`, `StudentProfile` compliance fields.

**Tests** — `tests/test_compliance.py` (9): cutoff NULL grandfathers all
(even perfectly-formatted PRs); pre-cutoff grandfathered; `merged_at ==
cutoff` scored (boundary); post-cutoff compliant via title / via commit
(non-merge) vs non-compliant (garbage, non-curriculum `Z9.9`); merge commits
alone never compliant; unmapped PRs unscored; set/clear + audit (naive →
UTC, both writes) + RBAC (anon 401, lead 403); advisory invariance
(summary/leaderboard/EXP/streak identical across cutoff writes).

Verified: `alembic upgrade head` → `e7f8a9b0c1d2 (head)` · **121 pytest
passed** (112 preserved + 9 new) · `tsc --noEmit` 0 · `next build` exit 0 ·
live API: invariants unchanged (total **480** EXP, `current_week=2`,
`completed=162`, DE4=60/0 merged, DE20=8, streaks DE3/DE8/DE14/DE16=2 rest 0),
cutoff NULL → all **105** mapped merged PRs grandfathered (0/0, percent
None); set `2026-11-15` → **98 grandfathered + 7 compliant + 0 non-compliant**
(DE1 4✓, DE15 1✓, DE20 2✓ — totals preserved), profile `DE1 pct=100.0`;
audit `compliance.cutoff.update` set+clear with before/after JSON; clear →
restored 105/0/0; anon **401** · browser: cutoff card "No cutoff set →
Scored from 15 Nov 2026, 00:00 → cleared" round-trip, Compliance badges
`100% 4✓ 0✗ scored` ↔ `GRANDFATHERED` ↔ `—`, profile pill appears/disappears
with the percent — **0 console errors**.

## 22. Verification queue evidence drawer & explicit rejection (2026-12-07)

Feature 5. Two halves: the invigilator can finally **see** the PR they are
ruling on, and can rule **no** with a reason that is enforced and audited.
Evidence is read from rows sync already persists — listing the queue makes
**zero extra GitHub API calls** (unauthenticated budget: 60 req/hr).

**Model / migration** — `pull_requests.merged_by` (nullable `varchar(255)`) +
`queue_status` enum gains **`rejected`**; migration
`f8a9b0c1d2e3_verification_evidence_reject` (revises `e7f8a9b0c1d2`;
`ALTER TYPE ... ADD VALUE IF NOT EXISTS` runs in the autocommit block, the
same pattern as `c5a8d2f91e07`). `VerificationQueue.resolved_by` /
`resolved_at` — columns that existed but were never populated — are now set
on **every** resolution.

**`merged_by` sourcing** — GitHub's **list** endpoint omits the key entirely
(verified live against `api.github.com`), only the **detail** endpoint
returns it. `PRRecord.merged_by` is parsed defensively in both parsers, and
`_process_pr` pays **one** `get_pull_request` detail call per newly
discovered / newly merged PR (inside the savepoint, so a rate limit rolls the
PR back whole — same semantics as the commit fetch). PRs already merged
before Feature 5 keep `NULL` forever: Feature 1's rate-limit budget forbids
re-fetching historical PRs, and the drawer honestly shows "not recorded".
Evidence only — never scored.

**API**
- `GET /api/admin/verification` rows gained `pr_body`, `pr_html_url`,
  `merged`, `merged_at`, `merged_by`, `commits[]` (`sha`, `message`,
  `author_login`, `authored_at` — the `committed_at` column under the name
  GitHub uses) alongside the Feature 1 `flags` + `changed_files`. Served with
  `selectinload(pr.commits)` — 2 queries, no N+1.
- `POST /api/admin/verification/{id}/resolve` gains **`reject`**:
  - blank / whitespace-only reason -> **400** `A non-blank rejection reason is
    required`; the field absent entirely -> **422** (the historical schema
    contract, which `dismiss`/`add_task` keep);
  - `resolution_note` is accepted as an **alias** of `reason`;
  - sets status `rejected`, `resolution`, `resolved_by`, `resolved_at`;
  - grants **0 tasks** (a supplied `task_id` is ignored) and never moves EXP;
  - writes one `audit_logs` row (`verification.reject`) whose `after` JSON
    carries the reason, queue kind, PR number/title/author, `merged_by`,
    student id + roll, `tasks_granted: 0` and the resulting status, with
    `before` = prior status; `actor_email` is now recorded on this path.

**Frontend** (`VerificationPanel.tsx`, dates via `format.ts`):
- **Inspect Evidence** drawer — right-side `role="dialog"` panel (backdrop +
  Escape to close): Open-on-GitHub link, merged at / **merged by** / queued /
  kind, why it is queued, Feature 1 sanity flags, changed files with `+/-`
  per file and totals, PR description (`pre`), and the full commit list with
  short-sha links, author and `formatDateTime(authored_at)`.
- **Reject Claim** — inline form: three quick-reason chips (*Wrong student
  folder*, *Task not actually completed*, *Duplicate/spam PR*) that pre-fill
  a **required** textarea; **Confirm rejection** stays disabled while the
  reason is blank, and the footer states "0 tasks will be granted". Dismiss /
  Credit task are untouched.
- `lib/api.ts`: `CommitEvidence` + the seven evidence fields on
  `VerificationItem`.

**Tests** — `tests/test_verification_evidence.py` (14): inline evidence fields
(body/html_url/merged/merged_at/commits with `authored_at`/files/flags);
listing the queue with `GitHubClient._get` booby-trapped (proves no network);
`merged_by` filled from the detail endpoint (exactly 1 call) vs an
already-merged historical PR (0 calls, stays `NULL`); list-payload
`merged_by` used without a detail call; blank / whitespace reject -> 400 with
status, EXP and audit unchanged; absent reason -> 422; anonymous -> 401;
reject-with-reason -> status `rejected`, `resolved_by`/`resolved_at` set,
**0 tasks granted** (even with `task_id` supplied), EXP untouched, visible
under `?status=rejected` and gone from `?status=pending`, one audit row with
reason + PR/student context + admin actor + before/after status;
`resolution_note` alias (and blank alias -> 400); `add_task` still credits
exactly one; `dismiss` still parks with 0; `dismiss` without reason still 422.

Verified: `alembic upgrade head` -> `f8a9b0c1d2e3 (head)` · **135 pytest
passed** (121 preserved + 14 new) · `tsc --noEmit` 0 · `next build` exit 0
(10/10 pages) · live API: anon 401, 28 pending items with all 15 evidence
keys, blank reason 400 / absent 422 / refused reject left status pending,
real reject -> 200 + listed under `rejected` + **EXP 480 and completed 162
unchanged** + one `verification.reject` audit row (`actor=admin@dotset.local`,
`tasks_granted=0`), queue item restored afterwards, invariants intact
(**480** EXP, `current_week=2`, `completed=162`, streaks DE3/DE8/DE14/DE16=2
rest 0, DE4=60, DE20=8) · browser: queue renders both new controls, drawer
shows GitHub link + "Merged by not recorded" + 2 commits with UTC times,
Escape closes it, Reject form chips pre-fill the required reason and enable
Confirm, Cancel closes it — **0 console errors**.

## 23. Weekly leaderboard freeze & random spot-check sampling (2026-12-07)

User request: *"Feature 6: Weekly Leaderboard Freeze & Random Spot-Check
Sampling"* — freeze a week's standings into an immutable snapshot, and draw a
random sample of merged PRs for a human code-quality read. **Both flows are
AUDIT-ONLY**: neither ever touches EXP, task credit, streaks or deadlines
(the test suite asserts summary/leaderboard/profile equality across freeze +
sample + review).

**DB** — migration `a4b5c6d7e8f9_freeze_spotcheck` (revises `f8a9b0c1d2e3`,
head), 2 new tables (total 21, §4), Python-side defaults only (house style):
- `weekly_snapshots`: `id`, `cohort_id` FK, `week_id` FK, `rows_json` (the
  full `WeeklyReport` serialized at freeze time), `frozen_by` FK `users.id`,
  `frozen_at` UTC, **`UNIQUE(cohort_id, week_id)` = `uq_snapshot_cohort_week`**
  — a frozen week cannot be silently overwritten.
- `spot_checks`: `id`, `cohort_id` FK, `week_number` int, `pr_id` FK
  `pull_requests.id`, `student_id` FK nullable (NULL = unmapped author),
  `status` enum `spot_check_status` (`pending`|`passed`|`flagged`), `notes`
  Text nullable, `sampled_by`/`reviewed_by` FK `users.id` (reviewer
  `ON DELETE SET NULL`), `sampled_at`/`reviewed_at` UTC,
  **`UNIQUE(cohort_id, pr_id)` = `uq_spotcheck_cohort_pr`** — the same PR is
  never sampled twice for a cohort; index `ix_spot_checks_status`.

**API** (5 new endpoints; reads lead+admin, mutations admin-only — the
established Feature 4 rule):
- `POST /api/admin/reports/weekly/{n}/freeze` — recomputes the report via the
  existing `weekly_report()`, stores `model_dump(mode="json")` as
  `rows_json`, audits `snapshot.freeze`. **409 `Week is already frozen`** on
  a duplicate (pre-check + `IntegrityError` catch — the UNIQUE constraint is
  the real guard against racing freezes); 404 unknown week.
- `GET /api/admin/reports/weekly/{n}/snapshot` — `{week_number, frozen_at,
  frozen_by (the admin's email via FK join), rows}` or **`null`** when the
  week was never frozen.
- `POST /api/admin/spot-checks/sample` — body `{week_number, count=3}`,
  `count` clamped **1..10**; candidates = merged PRs not already in
  `spot_checks`, **mapped students drawn first**, unmapped only top up the
  shortfall; `random.sample` (seedless); pool exhausted → 200 with an empty
  list; `week_number` is recorded on the row (audit round) but does not
  filter the pool; audits `spot_check.sample` with the drawn `pr_numbers`.
- `GET /api/admin/spot-checks` — optional `week_number`/`status` filters;
  rows carry `pr_number`, `pr_title`, `html_url`, `student_roll`,
  `student_name`, `status`, `notes`, `sampled_at`, `reviewed_at`
  (`selectinload(pr, student)` — no N+1); bad `status` → 422.
- `POST /api/admin/spot-checks/{id}/review` — `{status: "passed"|"flagged"
  (Literal → 422 otherwise), notes}`; **flagged + blank/absent notes → 400**
  (a flag without a reason is useless to the next reviewer); notes are
  stripped; sets `reviewed_by`/`reviewed_at`; re-review allowed (audit
  `before` keeps the prior verdict); audits `spot_check.review` with PR number
  + student roll context.

**Frontend** (`api.ts`: `WeeklySnapshot`, `SpotCheckItem`,
`SpotCheckStatus`; `ReportsPanel.tsx`, all timestamps via `format.ts`
en-GB + UTC):
- **Freeze Week Snapshot** button in the report header → on success the
  button is replaced by a **Live / Frozen** toggle (only rendered once a
  snapshot exists) plus a `Frozen at 07 Dec 2026, 15:44 · admin@dotset.local`
  badge; the Frozen view renders `snapshot.rows` with an explanatory note
  ("later activity never rewrites this view"). A 409 refreshes the snapshot
  so the toggle appears anyway. Switching weeks resets to Live.
- **Random spot-check sampling** section: `Sample 3 PRs` button, then the
  list — GitHub PR link (`target=_blank`), status badge (amber pending /
  emerald passed / rose flagged), `W{n}` chip, student roll + name (or
  "unmapped author"), PR title, `sampled … · reviewed …` UTC times, quoted
  note. **Pass** acts directly; **Flag** opens an inline form whose
  **Confirm flag stays disabled until a non-blank note is typed** (mirrors
  the Feature 5 reject form). Reviewed rows lose their controls.

**Tests** — `tests/test_freeze_spotcheck.py` (**8** new → **143 passed**,
135 preserved): freeze returns the full report + `frozen_by` email and is
**immutable** (setting a week deadline afterwards moves the live report but
not the snapshot); duplicate freeze → 409 with the original untouched;
RBAC matrix (anon 401 / lead read-yes-write-403 / admin, unknown week 404);
sampling prefers mapped students and two draws are **disjoint** (plus 0
snapshots created by sampling); `count` clamping (0→1, 999→min(10, pool))
and pool exhaustion → `[]`; unmapped top-up only after the mapped pool runs
dry; review passed (notes optional) vs flagged (blank → 400 with the row
still `pending`, real note stored stripped), invalid status 422, unknown id
404, both verdicts in `audit_logs` with `before=pending` + PR/student
context; list filters + 422 on a bad status filter; advisory invariance
(summary/leaderboard/DE4/DE20 identical across freeze + sample + flag —
anchored on equality because the 60-EXP baseline exists only in the live DB).

**Verified**: `alembic upgrade head` -> `a4b5c6d7e8f9 (head)` · **143 pytest
passed** · `tsc --noEmit` 0 · `next build` exit 0 (10/10 pages, servers
stopped first) · live API: anon 401 on all 4 new routes, freeze 200 →
`frozen_by=admin@dotset.local` → duplicate 409 → snapshot byte-identical on
re-read, unknown week 404, 4 sample draws (3+3+10+1) with zero PR overlap,
clamp verified, flagged-blank 400 / invalid status 422, pass+flag 200 with
notes stripped, audit rows exact (1 freeze / 4 sample / 2 review) · browser:
Reports tab renders both sections — freeze → badge + toggle + success
message, Live/Frozen views swap, `Sample 3 PRs` → 3 rows with GitHub links +
Pass/Flag, flag form disables Confirm until a note is typed, flag/pass flip
the badges and stamp UTC review times — **0 console errors**; state restored
afterwards (0 snapshots, 0 spot-checks, queue still 28 pending).

**Live baseline drift (not caused by Feature 6)** — a GitHub sync at
2026-12-07 15:03 UTC ingested real **merged PR #133** (student DE20): EXP
**480 → 484** (one `github_merged` row, +4), completions **162 → 163**,
merged PRs **116 → 117**, DE20 **8 → 12**. This **supersedes §11's 480/162
as the current baseline**; everything else unchanged (`current_week=2`,
streaks DE3/DE8/DE14/DE16 = 2 sum 8, DE4 = 60, 28 pending items, all
`due_date=NULL`).

**Residue** (documented, same pattern as §22): 11 `audit_logs` rows —
2 `snapshot.freeze`, 5 `spot_check.sample`, 4 `spot_check.review` (live-check
+ browser-smoke runs; the domain rows they referenced were deleted so the
Freeze/Sample buttons are fully usable again).
