# DOTSET — System Architecture (Step 1 Deliverable)

Status: **Research complete. No implementation started.**
Source of truth: `StartwithDot/DATA_ENGINEERING_SPRINT-1` (public, branch `main`).

---

## 1. What this product is

**Not a leaderboard.** DOTSET is a **cohort operations platform with GitHub-based contribution
verification**. The leaderboard is one output of the system, not the system.

Three experiences share one verified data layer:

| Actor | Needs | Never needs |
|---|---|---|
| **Student** | Own EXP, rank, tasks done/left, PR history, weekly trend | Other students' private data |
| **Weekly review lead** | Whole-cohort completion, who is behind, pending verification, weekly report — without Excel | Manual data entry of any kind |
| **Admin** | Student/mapping/curriculum/leader management, SYNC NOW, audit trail | Company GitHub credentials |

The platform reads **public GitHub REST API data only**. No company password, no PAT from Dotset,
no webhooks, no repo admin access.

---

## 2. Verified facts from the repository (do not re-invent these)

### 2.1 Repository
- Full name: `StartwithDot/DATA_ENGINEERING_SPRINT-1`, default branch `main`, public.
- 15 weeks, **118 tasks**, 44 task groups. (Verified programmatically against
  `docs/05-task-list.md`: per-week counts `9,7,6,8,9,7,9,7,5,7,9,10,7,9,9` = 118 unique task IDs.)
- Merge policy: **merge commit or rebase — never squash** (from `docs/06-team-roles.md`).
  This matters: authorship is preserved on merge, so PR author = contributor.
- CI workflows exist: `lint.yml`, `dbt-check.yml`, `dbt-build.yml`.
- 30 student folders exist: `students/DE1` … `students/DE30` (note: **`DE1`, not `DE01`** —
  the spec's `DE01` example does not match the real folder naming).
- The cohort roster supplied by the user has **19 students**, roll numbers
  `DE1`–`DE18` and `DE20` (no `DE19`). Folders `DE19`, `DE21`–`DE30` exist but have no enrolled student.

### 2.2 Live contribution data (fetched during research)
- **131 PRs total**: 116 merged, 15 closed-without-merge, 0 open.
- **13 distinct PR authors**, of which 12 are students and 1 is `StartwithDot` (admin restructure PR — must be excluded from student scoring).
- PR titles carry a task ID in **86/131** cases (66%). The remaining 34% need commit-message
  parsing or the manual verification queue.

### 2.3 Observed commit/PR formats the parser must accept
```
G0.1 first commit and setup check            ← canonical, task ID first
P0.1 first script with variables and strings
s1.2 create raw mca table                    ← lowercase tolerated
B1.1 write discovery brief                   ← leading whitespace tolerated
S1.2 create raw MCA table in bronze
Week2 work                                   ← no task ID → verification queue
task_1 / TASK 1                              ← no task ID → verification queue
DE03 task 1 discovery/discovery_brief.md     ← DE id + prose, no curriculum task id
reviewed P0.2 lists and dictionaries         ← must still extract P0.2
Merge branch 'week2-work-new' of ...         ← noise, must not create phantom tasks
```
Also observed in PR titles: `DE 20 :Add Snowflake login…`, `g0.1 DE14 setup check fixed`,
`G0 2 snowflake` (space inside ID), `Discovery Brief & Week 1 Tasks - DE5`.

### 2.4 Roles in the real operating model (richer than the spec)
`docs/06-team-roles.md` defines **four** positions, not one:
1. **Core admins** — instructors, permanent, full write access.
2. **Weekly review lead** — rotates weekly, first-pass PR reviewer, limited answer sheet.
3. **Weekly platform rotation group** — 2–4 students building `platform/` + `delivery/` that week,
   logged in `docs/platform-rotation-log.md`.
4. **Everyone else** — own practice folder + peer reviews.

The data model must therefore support **multiple leader-type assignments per week**
(review lead + rotation group), not a single `weekly_leader` row.

---

## 3. Curriculum structure (verified)

Hierarchy: **Cohort → Week → Group → Task** (4 levels, as the spec requires).

```
Data Engineering Sprint 1 (15 weeks, 118 tasks, 44 groups)
└── Week N "theme"
    └── Group "name" [optional MILESTONE]
        └── Task  id = <Letter><n>.<m>   e.g. G0.1, S3.5, P12.2, D10.1
```

Task ID letters (confirmed by `docs/05-task-list.md`):

| Letter | Meaning |
|---|---|
| `G` | Getting started |
| `B` | Business and Delivery |
| `S` | SQL and Data Modeling |
| `P` | Python |
| `D` | Data Platform |
| `A` | Architecture diagrams |

Group counts per week: `3,2,2,2,2,3,3,3,3,2,4,4,3,4,4` = 44.
Task counts per week: `9,7,6,8,9,7,9,7,5,7,9,10,7,9,9` = **118**.

The full machine-readable inventory (every week, group, task ID, name and description) is in
[`curriculum.json`](curriculum.json), extracted verbatim from `docs/05-task-list.md` +
`docs/04-week-map.md`. **Import it; do not type tasks by hand.**

`docs/04-week-map.md` states: *"If a week file and this map disagree, the week file wins."*
→ the sync/seed job should treat `docs/_week-templates/weekN.md` as authoritative and flag
divergence rather than silently overwriting.

---

## 4. High-level architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│  FRONTEND  Next.js (App Router) + TS + Tailwind + Framer Motion      │
│  Public: Landing · Cohort · Directory · Leaderboard · Curriculum ·   │
│          Activity · Student profile                                 │
│  Auth'd: Student dashboard · Review-lead dashboard · Admin          │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTPS / JSON  (session cookie, RBAC)
┌───────────────────────────────▼──────────────────────────────────────┐
│  BACKEND  FastAPI + Pydantic                                        │
│  ┌────────────┐ ┌─────────────┐ ┌──────────────┐ ┌───────────────┐   │
│  │ API layer  │ │  Services   │ │  Scheduler   │ │  Auth/RBAC    │   │
│  │ routers/   │ │ students    │ │ APScheduler  │ │ sessions      │   │
│  │            │ │ curriculum  │ │ every 15 min │ │ roles/perm    │   │
│  │            │ │ leaderboard │ │ + manual     │ │ audit         │   │
│  │            │ │ reports     │ │   trigger    │ │               │   │
│  └────────────┘ └─────────────┘ └──────┬───────┘ └───────────────┘   │
│                                        │                             │
│  ┌─────────────────────────────────────▼───────────────────────────┐ │
│  │ GITHUB PIPELINE (public REST API only)                          │ │
│  │  fetch → normalize → parse tasks → validate → persist → award  │ │
│  │  rate-limit aware · incremental · idempotent · fully logged     │ │
│  └─────────────────────────────────────┬───────────────────────────┘ │
└────────────────────────────────────────┼─────────────────────────────┘
                                         │ SQLAlchemy / Alembic
                          ┌──────────────▼──────────────┐
                          │  PostgreSQL                 │
                          │  15 tables + constraints    │
                          └─────────────────────────────┘
                                         ▲
                          GitHub REST API (public, unauthenticated
                          or optional dev-owned token)
```

**Why this split:** the spec mandates this stack (Part 14) and it fits — Next.js gives the premium
animated frontend, FastAPI gives typed async Python for the GitHub pipeline, PostgreSQL gives the
uniqueness constraints that make EXP/task-credit rules *structurally* impossible to violate
rather than merely "not implemented".

**No architectural deviations from the spec are proposed.** One optional addition, flagged for
approval later: an optional `GITHUB_TOKEN` env var owned by *the developer's own account*
(read-only, public repo). This does **not** violate Part 7 — it is not company credentials — and it
raises the rate limit from 60 to 5,000 requests/hour. The system must work without it.

---

## 5. Database design (PostgreSQL)

15 tables. Constraints encode the business rules so the DB rejects violations.

### 5.1 Identity & cohort
| Table | Purpose | Key constraints |
|---|---|---|
| `users` | login accounts | `email` unique; `role` ∈ {admin, lead, student}; `password_hash` |
| `cohorts` | DE Sprint 1 now; Rust/UI-UX later | `slug` unique; `status` ∈ {active, upcoming, archived} |
| `students` | roster | `cohort_id` FK; `roll_no` unique per cohort; `github_username` nullable unique; `enrollment_status`; denormalized `exp_total`, `rank` (rebuilt each sync) |
| `student_folder_assignments` | `students/DE15` ↔ student | unique `(cohort_id, folder_path)`; unique `(student_id)` |

### 5.2 Curriculum
| Table | Purpose | Key constraints |
|---|---|---|
| `weeks` | 15 rows | unique `(cohort_id, week_number)` |
| `task_groups` | 44 rows | unique `(week_id, name)`; `is_milestone` bool |
| `tasks` | 118 rows | **unique `(cohort_id, task_id)`** — `G0.1` globally unique in this cohort; FKs to week + group; `description`, `sort_order` |

### 5.3 GitHub evidence
| Table | Purpose | Key constraints |
|---|---|---|
| `pull_requests` | one row per PR | **unique `(repo_full_name, pr_number)`**; `state`, `merged` bool, `merged_at`, `author_login`, `title`, `body`, `student_id` nullable FK |
| `pull_request_commits` | commits of each PR | **unique `(pr_id, commit_sha)`**; `message` |
| `task_completions` | **the** completion ledger | **unique `(student_id, task_id)`** ← duplicate credit is *impossible*; FK `task_id` → `tasks` (spec: every completion references a valid task); `pr_id` FK; `source` ∈ {auto, manual}; `verified_at` |
| `exp_transactions` | EXP ledger | **unique `(repo_full_name, pr_number)`** ← a PR can never pay twice; `amount` = 4; `reason`; `processed_at`; `student_id` FK; **CHECK `amount > 0`** and every row links to a merged PR |

### 5.4 Operations
| Table | Purpose | Key constraints |
|---|---|---|
| `weekly_leaders` | review lead **and** rotation group | unique `(week_id, student_id, role_kind)`; `role_kind` ∈ {review_lead, platform_rotation}; `assigned_by`, `assigned_at` (random or admin) |
| `synchronization_logs` | every run | `started_at`, `finished_at`, `status` ∈ {running, success, partial, failed}, counters (new/merged/processed/tasks/exp/invalid/errors), `trigger` ∈ {schedule, manual}, `error_detail` |
| `manual_task_corrections` | admin fixes | `old_task_id`, `new_task_id`, `reason`, `actor_id`; **always inserts into `audit_logs`** |
| `audit_logs` | immutable trail | `actor_id`, `action`, `entity`, `entity_id`, `before`, `after`, `created_at` |
| `verification_queue` *(16th, added)* | ambiguous/unidentified items | `pr_id`, `kind` ∈ {no_task_declared, unknown_contributor, invalid_task_id, conflicting_task}; `status` ∈ {pending, resolved, dismissed}; `resolution` |
| `sync_state` *(17th, added)* | single-row runtime state | `last_success_at`, `next_run_at`, `last_page_fetched`, `running_lock` (prevents concurrent jobs) |
| `user_sessions` *(18th, added)* | server-side sessions (Part 13) | `token_hash` PK (tokens stored SHA-256 — a DB leak cannot be replayed); `expires_at`, `revoked_at` |

**Why the extra tables:** the spec requires a manual verification queue (Part 5.2, 8),
duplicate-job prevention + next-sync timestamp (Part 7.2), and secure session management
(Part 13 — sessions must be revocable server-side, so they cannot live in a client-only
cookie). Folding them into existing tables would bury required behavior.

### 5.5 Derived values (never hardcoded, never stored as truth)
- **`TOTAL_EXP = count(distinct merged PRs credited to student) × 4`**, computed from
  `exp_transactions` (which itself is derived from `pull_requests.merged_at IS NOT NULL`).
- **Task completion %** = `count(task_completions)` / `118` (curriculum scope only).
- **Rank** = order by `exp_total DESC`, tie-break **deterministic**:
  `exp DESC → earliest last merged PR (faster = higher) → roll_no ASC`.
  The tie-break is documented on the leaderboard page itself (spec Part 9.5).

Three metrics stay separate everywhere in schema, API and UI:
**task completions ≠ merged PR count ≠ EXP**.

---

## 6. GitHub integration design

### 6.1 Endpoints used (public, no auth required)
```
GET /repos/StartwithDot/DATA_ENGINEERING_SPRINT-1/pulls?state=all&per_page=100&page=N
GET /repos/.../pulls/{n}                 (only if a PR changed since last sync)
GET /repos/.../pulls/{n}/commits         (only for new/changed merged PRs)
GET /repos/.../commits?since=...         (secondary signal, never merge-evidence)
```
**Merge evidence** = `state == "closed" AND merged_at != null`. Commit existence is never
sufficient (Part 7.1). `merged_at` is the timestamp of record.

### 6.2 Sync algorithm (idempotent, incremental)

```
acquire sync_state.running_lock        ← skip if held (no duplicate jobs)
log row: status=running, trigger=schedule|manual

1. LIST PRs paginated (per_page=100)
   - use If-None-Match ETag caching where possible
   - upsert into pull_requests on (repo, pr_number)  ← duplicate-safe
2. DELTA = PRs where merged_at changed OR pr_number not seen before
3. for each PR in DELTA:                       ← EACH PR IS ATOMIC (savepoint)
   BEGIN SAVEPOINT; on any failure → ROLLBACK TO SAVEPOINT, so a rate-limited
   or crashed PR leaves NO partial row and is retried next run (resumable)
   a. fetch commits (if merged) → upsert on (pr_id, sha)
   b. resolve student: students.github_username == pr.user.login
        ├─ found  → pr.student_id = student
        └─ not found → verification_queue{unknown_contributor}  (never guess, never award)
   c. extract task IDs from: commit messages → PR title → PR body (in that order)
   d. validate each ID against tasks table
        ├─ valid   → insert task_completions ON CONFLICT DO NOTHING  (dup-safe)
        ├─ invalid → verification_queue{invalid_task_id}
        └─ none    → verification_queue{no_task_declared}
        (EXP is still awarded even when no task is decodable — Part 5.3)
   e. if merged and student known:
        insert exp_transactions (amount=4)
        ON CONFLICT (repo, pr_number) DO NOTHING  ← pay-once guarantee
4. recompute: student exp_total, completed counts, ranks, cohort progress
   (runs in the `finally` block — even a rate-limited `partial` run persisted
   real rows, so the display projection is always rebuilt before reporting)
5. log row: status=success + counters; update last_success_at, next_run_at
6. release lock
on ANY exception → status=failed, keep ALL existing rows untouched,
                   keep last good data visible, release lock, retry with backoff
```

**Never overwrite valid records with incomplete data** (Part 15): writes are additive upserts;
a partial fetch never deletes or nulls existing fields.

### 6.3 Scheduler
- **APScheduler** (AsyncIOScheduler) inside the FastAPI process — runs every 15 minutes,
  backend-owned, independent of any browser (Part 7.2).
- Also exposes `POST /api/admin/sync` for **SYNC NOW**, which enqueues the *same* job
  (same lock) so manual and scheduled runs can never double-process.
- Reports: `last_success_at`, `next_run_at`, per-run counters — surfaced in admin dashboard.

### 6.4 Rate-limit & failure strategy
- Unauthenticated: **60 req/hour/IP**. Incremental design means steady-state usage is
  ~1 list call + Δ commits per 15 min ≈ 4 + Δ per hour — comfortable headroom.
- Full historical backfill (first run) costs ~1 list + 118 commit calls → **exceeds 60/hour**.
  Mitigation: (a) optional dev-owned token → 5,000/hr; (b) without it, backfill paginates
  commit fetches across runs with resumable cursor in `sync_state` and honors `Retry-After` /
  `X-RateLimit-Reset`; (c) persist `403/429` as `status=partial`, not failure.
- Outage → serve last successful sync, banner shows staleness, zero data loss.

### 6.5 Task extraction rules (parser)
1. Scan text for `\b([GDBSPAd])\s?(\d{1,2})\.(\d{1,2})\b` — tolerant of case, `G0 2`, whitespace.
2. Also accept explicit form `DE-TASK: W01 | G0.1, G0.2, B1.1` and `Week 1 – G0.1, G0.2`.
3. Validate against `tasks` table — **unknown ID → queue, never invented** (Part 5.2).
4. Ignore merge-commit noise (`Merge branch …`).
5. Strip leading `DE\d+` prefixes and `Week N` context, but use `W01`/`Week 1` to disambiguate
   if a future cohort reuses IDs.
6. Standardized format encouraged in UI/docs: `DE-TASK: W01 | G0.1, G0.2` — but all of
   A/B/C approaches in Part 5 are accepted.

---

## 7. Authentication & authorization

- Email + password, **server-side session cookie** (HttpOnly, SameSite=Lax, Secure in prod),
  argon2/bcrypt hashing. No secrets in frontend code.
- Roles: `admin` → everything; `student` → own dashboard/profile + public pages;
  `review_lead` → lead dashboard **for their assigned week only** (checked against `weekly_leaders`).
- GitHub OAuth explicitly **deferred** (spec says optional, and would need a company app anyway).
- Controlled admin provisioning: first admin seeded via env var; further admins created by admins.
- CSRF: SameSite cookies + origin check on mutating requests.
- All admin mutations write `audit_logs`.

---

## 8. API surface (draft)

```
PUBLIC
  GET  /api/summary                    landing stats
  GET  /api/cohorts                    incl. upcoming Rust / UI-UX (status=upcoming)
  GET  /api/cohorts/de-sprint-1
  GET  /api/students                   ?search=&sort=
  GET  /api/students/{roll_no}         profile + PR history + weekly chart
  GET  /api/leaderboard                ?scope=overall|week&week=N
  GET  /api/curriculum                 weeks → groups → tasks (+ optional completion)
  GET  /api/activity/prs               ?student=&week=&status=&from=&to=
  GET  /api/reports/weekly/{week}      report payload

AUTH
  POST /api/auth/login | /logout | GET /me
  GET  /api/dashboard/me               student dashboard
  GET  /api/dashboard/lead             lead dashboard (authorized week only)

ADMIN
  POST /api/admin/sync                 SYNC NOW → {new_prs, merged, tasks, exp, invalid, errors}
  GET  /api/admin/sync/status          last/next sync, counters, log history
  CRUD /api/admin/students             + github_username mapping
  POST /api/admin/mapping/resolve      unidentified contributor → student
  GET  /api/admin/verification         queue; POST …/resolve
  POST /api/admin/leaders              random assign or manual override (audited)
  POST /api/admin/corrections          manual task correction (audited)
  GET  /api/admin/exp/transactions
  GET  /api/reports/export.csv|.pdf
```

---

## 9. Frontend plan (premium, dark, animated)

Stack per spec: Next.js + TypeScript + Tailwind + Framer Motion + Recharts + Lucide.

**Design system:** near-black `#07090F` base, deep navy panels, electric blue → violet → cyan
accents, green success, muted grey secondary. Strong typography and spacing; *limited*
glassmorphism (spec forbids excess), no decorative clutter.

**Pages (11):** Landing (animated hero, gradient/particle background, counters, leaderboard
preview) · Cohort overview (+ Rust/UI-UX shown as *not yet activated*) · Student directory ·
Student profile · Leaderboard (top-3 podium, overall/weekly, animated row movement) ·
Curriculum explorer (15 weeks → 44 groups → 118 tasks) · GitHub activity (filters) ·
Student dashboard · Review-lead dashboard · Admin dashboard (tabs incl. SYNC NOW) · Login.

**Motion:** page transitions, scroll reveals, animated counters/progress, leaderboard layout
animation, skeletons, modal transitions — all gated behind `prefers-reduced-motion`.

**Responsive:** desktop/laptop/tablet/mobile; mobile nav designed as its own bottom/sheet
navigation, not a squeezed sidebar.

---

## 10. Testing plan (maps to spec Part 17's 20 scenarios)

| # | Scenario | Layer |
|---|---|---|
| 1 | 1 task, merged PR → 4 EXP | unit |
| 2 | 3 tasks, one merged PR → 4 EXP | unit |
| 3 | 3 separate merged PRs → 12 EXP | unit |
| 4 | closed-not-merged → 0 EXP | unit |
| 5 | duplicate task in 2nd merged PR → +4 EXP, no 2nd completion | integration |
| 6 | re-running sync twice → no new rows | integration |
| 7 | invalid task ID → queue, no completion | unit |
| 8 | unknown contributor → queue, 0 EXP | integration |
| 9 | missing task declaration → EXP yes, completion no, queue yes | integration |
| 10 | rate limit 429 → partial status, Retry-After honored | unit (mocked HTTP) |
| 11 | API outage → last good data intact | integration |
| 12 | manual correction → completion moved + audit row | integration |
| 13 | weekly leader random + manual + override | integration |
| 14 | weekly report numbers correct | integration |
| 15 | EXP = merged × 4 across fixture set | unit |
| 16 | ranking + documented tie-break | unit |
| 17 | student cannot access lead/admin routes | e2e |
| 18 | admin-only mutations rejected for others | e2e |
| 19 | scheduler fires every 15 min | scheduler test w/ fast clock |
| 20 | historical backfill of the real 131 PRs | e2e against live API (Step 5) |

Plus: parser fixture suite built from the **real** commit/PR strings recorded in §2.3.

---

## 11. Delivery phases (aligned to the agreed 5 steps)

| Step | Scope | Architecture anchor |
|---|---|---|
| **1. Understand** ✅ | Repo research, curriculum extraction, architecture | this doc + `curriculum.json` |
| **2. Foundation** | DB + migrations, backend core, student mapping, curriculum seed, GitHub client | §4–§6 |
| **3. Visual** | Full premium frontend with real API contracts (mocked data OK *inside this phase only*) | §9 |
| **4. Connect** | Wire pages → backend, 15-min scheduler, EXP calc, task tracking, reports | §6.3, §8, §10 |
| **5. Test** | 20 scenarios + live GitHub data, fix critical bugs | §10 |
| Later | Rust / UI-UX cohorts, Discord, badges, OAuth | `cohorts.status=upcoming` already modeled |

Deployment (spec Phase 7) is prepared after Step 5.

---

## 12. Open items requiring a decision later (not blocking Steps 2–4)

1. **PostgreSQL availability on this Windows machine** — Docker Desktop vs. native install vs.
   embedded `postgres` for dev. Default plan: native if present, otherwise Docker; production
   uses managed Postgres either way.
2. **Student ↔ GitHub username mapping** — only partial evidence exists in public data
   (e.g. `BILIN7`→DE5, `jabir-n`→DE6, `Ajay05978`→DE14, `Aslam-cloud-web`→DE20,
   `alanrenny123`→DE03, branch/title hints). The remaining ~7 students have **no** PRs yet.
   Ship an admin mapping UI + seed file with the confident mappings; leave the rest unmapped
   (they will surface as `unknown_contributor` — which is the correct behavior).
3. **Optional dev-owned `GITHUB_TOKEN`** — recommended for backfill speed, never required.

Nothing in this architecture depends on any of these decisions.
