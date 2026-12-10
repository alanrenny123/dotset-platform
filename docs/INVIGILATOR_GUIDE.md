# DOTSET — Invigilator & Reviewer Guide

> Plain-English guide to every feature in **DOTSET** (*Data Engineering Sprint 1*), built for invigilators, mentors, and weekly review leads.
>
> - **Live Website**: [https://dotset-platform.vercel.app/](https://dotset-platform.vercel.app/)
> - **Full Walkthrough Video**: [`docs/dotset-walkthrough.mp4`](dotset-walkthrough.mp4)
> - **Tracked GitHub Repo**: [`StartwithDot/DATA_ENGINEERING_SPRINT-1`](https://github.com/StartwithDot/DATA_ENGINEERING_SPRINT-1)

---

## 1. How Scoring, Streaks & Rankings Work

DOTSET separates **EXP**, **Merged PRs**, and **Task Completions** so nothing is conflated or guessed:

1. **EXP (`4 EXP per merged PR`)**:
   - Only pull requests with `state = closed` **and** a real `merged_at` timestamp earn `+4 EXP` — paid **at most once** per PR (`UNIQUE(repo_full_name, pr_number)`).
   - Closed-without-merge PRs earn **0 EXP**.
   - Pre-launch historical baseline exceptions (such as `DE4`) are stored in `exp_transactions` with `source = 'historical_backfill'` and never interfere with future PR payouts.
2. **Ranking Rule (Deterministic Tie-Break)**:
   - Overall Leaderboard ranks by **EXP descending** → **earliest last merged PR** → **roll number ascending**.
   - Weekly Leaderboard ranks by **tasks completed in that week's curriculum** → **EXP descending**.
3. **Activity Streak (Option 1 — Consecutive Completed Weeks)**:
   - A week counts as **Completed** when a student has **0 pending tasks** in that week.
   - Streak counts **consecutive completed weeks backwards from the current active week** and stops at the first incomplete week (e.g., Week 1 done + Week 2 incomplete → `0`; Week 1 + Week 2 done → `2`; catching up on Week 2 later restores the chain).

---

## 2. Public Pages (Student & Mentor Views)

- **Home (`/`)**: Interactive physics hero (`Shake` / `Reset` / drag), live cohort stats, Top-3 podium, swipeable 8-clause RuleDeck, and platform capabilities.
- **Leaderboard (`/leaderboard`)**: Top-3 spotlight cards (`#1` Yellow, `#2` Sky Blue, `#3` Mint Green), `Overall` vs `Weekly` (Weeks 1–15) switcher, live search by name/roll, and `StreakBadge` (`🔥 N wk streak`).
- **Student Profile (`/students/[roll]`)**:
  - Unlocked achievement stickers (`Top 3`, `2+ Wk Streak`, `10+ Merged PRs`, `Week N Complete`), 4 stat cards, and curriculum progress bar.
  - **EXP Activity Chart**: Per-week / per-month EXP earned (`0`-filled on inactive periods so drops in activity are immediately visible).
  - **Pull Request History**: Every PR with merge badge, date, declared tasks, and GitHub link.
  - **Interactive Weekly Task Status (`WeeklyProgressGrid`)**: Click any of the 15 week cards to expand **Pending Tasks** (listed first) and **Completed Tasks** with exact task IDs, full names, milestone tags, and deadline timeliness badges.
- **Curriculum (`/curriculum`)**: All 15 weeks, 44 groups, and 118 tasks (`?student=DE3` highlights one student's completions).
- **Activity (`/activity`)**: Live feed of every PR in the repository with merge-state filters and pagination.

---

## 3. Invigilator Operations Console (`/admin`)

Sign in via `/login` (`admin` role has all 6 tabs; `lead` role has access to **Reports**).

### Feature 1 — Folder-Ownership & PR Sanity Checks (Anti-EXP Farming)
- When new/delta merged PRs sync from GitHub, DOTSET inspects changed files and commit patterns and flags suspicious PRs in **Verification queue**:
  - **Outside Folder**: Modifies another student's `students/DE*/` folder or touches zero files in the student's own `students/DE{n}/` folder.
  - **Trivial Diff**: Total `additions + deletions <= 2` lines.
  - **Duplicate / Burst**: Re-declares only already-completed tasks, or multiple merged PRs within 10 minutes with no new tasks.
- Flags are **advisory** (highlighted with warning badges in `/admin`) and never auto-deduct EXP.

### Feature 2 — Week Deadlines & On-Time vs. Late Tracking
- In **Reports**, admins can set or clear a UTC `due_date` for any week (`Week 1–15`).
- Completed tasks are automatically labeled **`On-time`** (`completed_at <= due_date`) or **`Late`** (`completed_at > due_date`) in both the student profile (`WeeklyProgressGrid`) and the weekly report table.
- Deadlines are advisory and never alter EXP or Option 1 streaks.

### Feature 3 — Inactivity / "Silent Dropout" Radar
- In **Students & mapping**, each student is classified from existing PR and task timestamps (zero extra GitHub API calls):
  - **Active**: Activity within the last `7` days.
  - **Slowing**: `8–14` days idle.
  - **At-Risk**: `> 14` days idle (or mapped GitHub handle with no recorded activity).
  - **Unmapped**: No GitHub username mapped and no completions yet.
- Filter pills (`All`, `At-Risk`, `Slowing`, `Active`, `Unmapped`) let invigilators spot stalled students in one click.

### Feature 4 — Post-Launch Commit Format Compliance Tracker
- In **Students & mapping**, admins can set a **Format Compliance Cutoff** timestamp (`compliance_cutoff_at`).
- **Pre-launch PRs (`merged_at < cutoff` or `cutoff = NULL`)** are **Grandfathered** so early unstructured commits are never penalized.
- **Post-launch PRs (`merged_at >= cutoff`)** are scored on whether the PR title or commits declare a valid curriculum task ID, showing each student's **Compliance %** in `/admin` and on their profile.

### Feature 5 — Verification Queue Evidence Drawer & Explicit Rejection
- In **Verification queue**, clicking **Inspect Evidence** opens an inline drawer showing:
  - Direct GitHub PR link, PR description, `merged_by` reviewer, full commit message list, changed files (`+additions / -deletions`), and Feature 1 sanity flags.
- Admins can **Approve & Credit Task** (selecting the exact task ID) or **Reject Claim** with a mandatory reason (e.g. `"Wrong student folder"`, `"Task not actually completed"`), which logs every decision to **Audit log**.

### Feature 6 — Weekly Leaderboard Freeze & Random Spot-Check Sampling
- **Freeze Week Snapshot** (in **Reports**): Locks a week's standings into an immutable `weekly_snapshots` record (`409` prevents overwriting), letting admins toggle between **Live** and **Frozen** standings.
- **Random Spot-Check Sampling** (in **Reports**): Samples `N` (1–10) random merged PRs for human code-quality review and lets invigilators mark each as **`Passed`** or **`Flagged`** (requiring review notes, logged to **Audit log**).

---

## 4. Filtered Weekly Report PDF Export

In **Reports**, clicking **Export Report (PDF)** opens a modal where leaders/admins can:
1. Choose any **Week (`1–15`)**.
2. Pick one of 4 filters (with `This week only` vs `All weeks up to Week N` sub-options):
   - **All Students**
   - **Students with Pending Tasks** (`This week only` or `Weeks 1–N`)
   - **Students Who Completed All Tasks** (`This week only` or `Weeks 1–N`)
   - **Students Who Haven't Completed Any Task** (`This week only` or `0 tasks across Weeks 1–N`)
3. Download a landscape A4 **Excel-style grid PDF** containing Roll No, Student Name, **Discord Username**, Done/Total, Pending count, Completion %, Status, **Pending Task IDs**, and EXP.

---

## 5. How the 24/7 Automated Pipeline Works

- **Every 10 minutes**: `cron-job.org` pings `https://dotset-backend.onrender.com/health` so Render stays awake.
- **Every 15 minutes**: Render (`APScheduler`, `SYNC_ENABLED=1`) checks `StartwithDot/DATA_ENGINEERING_SPRINT-1` for new/merged PRs, awards `+4 EXP`, credits valid task IDs, updates Option 1 streaks & ranks, and writes to **Neon PostgreSQL**.
- **Vercel (`https://dotset-platform.vercel.app/`)** serves the live UI and proxies `/api/**` to Render.
- **Manual review is only needed** when a PR lacks a valid task ID, triggers a Feature 1 sanity flag, or comes from an unmapped GitHub username.
