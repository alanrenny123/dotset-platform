/**
 * DOTSET API client.
 *
 * Server components fetch directly from the backend (no cookies needed);
 * browser code goes through the same-origin /api proxy so the session
 * cookie travels along.
 */

export const BACKEND_URL = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

/* ------------------------------------------------------------------ types */

export interface PlatformSummary {
  cohort_name: string;
  cohort_slug: string;
  students: number;
  weeks: number;
  tasks: number;
  completed_tasks: number;
  completion_percent: number;
  total_merged_prs: number;
  total_exp_awarded: number;
  open_verification_items: number;
  last_sync_at: string | null;
  next_sync_at: string | null;
  current_week: number | null;
  current_leader: {
    roll_no: string;
    full_name: string;
    role_kind: string;
    week_number: number;
  } | null;
}

export interface LeaderboardRow {
  rank: number;
  roll_no: string;
  full_name: string;
  github_username: string | null;
  avatar_url: string | null;
  exp_total: number;
  merged_pr_count: number;
  completed_task_count: number;
  progress_percent: number;
  streak: number;
}

export interface LeaderboardResponse {
  scope: "overall" | "week";
  week: number | null;
  tie_break_rule: string;
  items: LeaderboardRow[];
  generated_at: string;
}

export interface StudentBrief {
  roll_no: string;
  full_name: string;
  github_username: string | null;
  avatar_url: string | null;
  exp_total: number;
  merged_pr_count: number;
  completed_task_count: number;
  rank: number | null;
  /** Consecutive completed weeks counted back from the current active week. */
  streak: number;
}

export interface PRHistoryItem {
  pr_number: number;
  title: string | null;
  state: "open" | "closed";
  merged: boolean;
  merged_at: string | null;
  author_login: string;
  html_url: string | null;
  exp_awarded: number;
  tasks: string[];
}

export interface WeekTask {
  task_id: string;
  name: string;
  is_milestone: boolean;
  completed: boolean;
  /** Feature 2 — credit timestamp (task_completions.verified_at), UTC ISO. */
  completed_at: string | null;
  /**
   * Against the week deadline: "on_time" (<= due_date), "late" (after), or
   * "no_deadline" (week has no due_date). null while not completed.
   */
  timeliness: "on_time" | "late" | "no_deadline" | null;
}

export interface WeekProgress {
  week_number: number;
  title: string;
  total: number;
  completed: number;
  pending: number;
  percent: number;
  /** Feature 2 — advisory deadline; null = none set (no punctuality UI). */
  due_date: string | null;
  on_time: number;
  late: number;
  tasks: WeekTask[];
}

export interface StudentProfile {
  student: StudentBrief;
  progress_percent: number;
  remaining_tasks: number;
  weekly_exp: { week: string; exp: number }[];
  recent_prs: PRHistoryItem[];
  completed_task_ids: string[];
  week_progress: WeekProgress[];
  streak: number;
  mapping_confidence: string | null;
  mapping_evidence: string | null;
  /** Feature 4 — post-launch format compliance (advisory, None = grandfathered). */
  compliant_prs: number;
  non_compliant_prs: number;
  compliance_percent: number | null;
}

export interface TaskOut {
  task_id: string;
  name: string;
  description: string | null;
  is_milestone: boolean;
  completed: boolean;
}

export interface GroupOut {
  name: string;
  is_milestone: boolean;
  tasks: TaskOut[];
}

export interface WeekOut {
  week_number: number;
  title: string;
  groups: GroupOut[];
  completed_count: number;
  total_count: number;
}

export interface CurriculumResponse {
  cohort: string;
  total_tasks: number;
  weeks: WeekOut[];
}

export interface ActivityResponse {
  items: PRHistoryItem[];
  total: number;
  counts: {
    merged: number;
    open: number;
    closed_unmerged: number;
    total: number;
  };
}

export interface StudentListResponse {
  items: StudentBrief[];
  total: number;
}

export interface CurrentUser {
  id: number;
  email: string;
  role: "admin" | "student" | "lead";
  display_name: string | null;
  student_roll_no: string | null;
}

export interface SyncStatusResponse {
  running: boolean;
  last_success_at: string | null;
  next_run_at: string | null;
  last_error: string | null;
  backfill_complete: boolean;
  interval_minutes: number;
  recent_runs: {
    id: number;
    trigger: string;
    status: string;
    started_at: string;
    finished_at: string | null;
    new_prs: number;
    merged_prs_processed: number;
    task_records_added: number;
    exp_transactions_created: number;
    invalid_task_mappings: number;
    unknown_contributors: number;
    api_calls: number;
    error_detail: string | null;
  }[];
}

export interface SyncRunResponse {
  trigger: string;
  status: string;
  prs_scanned: number;
  new_prs: number;
  merged_prs_processed: number;
  task_records_added: number;
  exp_transactions_created: number;
  invalid_task_mappings: number;
  unknown_contributors: number;
  api_calls: number;
  errors: string[];
}

/** One file changed by a PR (Feature 1 sanity summary). */
export interface ChangedFile {
  path: string;
  additions: number;
  deletions: number;
  changes: number;
}

/** One commit of the PR under inspection (Feature 5 evidence drawer). */
export interface CommitEvidence {
  sha: string;
  message: string | null;
  author_login: string | null;
  /** UTC ISO timestamp (`pull_request_commits.committed_at`). */
  authored_at: string | null;
}

export interface VerificationItem {
  id: number;
  kind: string;
  payload: string | null;
  detail: string | null;
  status: string;
  created_at: string;
  pr_number: number | null;
  pr_title: string | null;
  author_login: string | null;
  /**
   * Anti-farming sanity flags from the backend (`outside_student_folder`,
   * `trivial_diff`, `duplicate_task_or_burst`). Empty for a clean PR and for
   * queue kinds that are not sanity-related — the UI never derives them.
   */
  flags: string[];
  /** File summary the flags were computed from (may be empty). */
  changed_files: ChangedFile[];
  /* -- Feature 5: inline PR evidence (read from DB rows, no GitHub call) -- */
  /** PR description verbatim from GitHub. */
  pr_body: string | null;
  pr_html_url: string | null;
  merged: boolean;
  /** UTC ISO timestamp of the merge. */
  merged_at: string | null;
  /**
   * Who merged it. Only GitHub's PR *detail* endpoint carries this, so rows
   * synced before Feature 5 may report null ("not recorded").
   */
  merged_by: string | null;
  /** Full commit list, oldest first. */
  commits: CommitEvidence[];
}

/* ------------------------------------------------- week deadlines (F2) */

/** Feature 3 — inactivity radar status (advisory, DB-only). */
export type ActivityStatus = "active" | "slowing" | "at_risk" | "unmapped";

/** One row of `GET /api/admin/students`. */
export interface AdminStudent {
  id: number;
  roll_no: string;
  full_name: string;
  github_username: string | null;
  mapping_confidence: string | null;
  mapping_evidence: string | null;
  exp_total: number;
  merged_pr_count: number;
  completed_task_count: number;
  rank: number | null;
  folder_path: string | null;
  /** Latest of merged PR merged_at and completion verified_at (UTC ISO). */
  last_activity_at: string | null;
  days_since_last_activity: number | null;
  activity_status: ActivityStatus;
  /** Feature 4 — post-launch format compliance (advisory). */
  compliant_prs: number;
  non_compliant_prs: number;
  grandfathered_prs: number;
  compliance_percent: number | null;
}

export interface AdminStudentsResponse {
  students: AdminStudent[];
  unmapped_github_accounts: string[];
  activity_counts: Record<ActivityStatus, number>;
  /** Feature 4 — NULL = tracking disabled (every PR grandfathered). */
  compliance_cutoff_at: string | null;
}

/** One row of `GET /api/admin/weeks`. */
export interface AdminWeek {
  week_number: number;
  title: string;
  due_date: string | null;
}

/** Per-student row of `GET /api/admin/reports/weekly/{n}`. */
export interface StudentReportRow {
  roll_no: string;
  full_name: string;
  total_tasks: number;
  completed_tasks: number;
  remaining_tasks: number;
  completion_percent: number;
  merged_pr_count: number;
  exp_earned: number;
  on_time_count: number;
  late_count: number;
  /** Feature 3 — inactivity radar (null = never any recorded activity). */
  days_since_last_activity: number | null;
  activity_status: ActivityStatus;
  /** Discord handle from the cohort tracker (weekly report exports). */
  discord_username: string | null;
  /** THIS week's task counts (PDF columns + export filters). */
  week_total_tasks: number;
  week_completed_tasks: number;
  week_pending_tasks: number;
  /** Exact pending task IDs for the week (e.g. ["P0.1", "P0.4"]). */
  pending_task_ids: string[];
  /** Weeks 1..N totals for the cumulative PDF export scope. */
  cumulative_total_tasks: number;
  cumulative_completed_tasks: number;
  cumulative_pending_tasks: number;
  cumulative_pending_task_ids: string[];
}

export interface WeeklyReport {
  cohort: string;
  week_number: number;
  week_title: string | null;
  total_students: number;
  total_available_tasks: number;
  students_with_at_least_one_task: number;
  total_completed_records: number;
  total_pending_records: number;
  overall_completion_percent: number;
  total_merged_prs: number;
  total_exp: number;
  due_date: string | null;
  rows: StudentReportRow[];
}

/** One frozen end-of-week standings snapshot (Feature 6). */
export interface WeeklySnapshot {
  week_number: number;
  /** UTC ISO timestamp of the freeze. */
  frozen_at: string;
  /** Email of the admin who froze the week. */
  frozen_by: string | null;
  /** The full WeeklyReport exactly as it stood at freeze time. */
  rows: WeeklyReport;
}

export type SpotCheckStatus = "pending" | "passed" | "flagged";

/** One randomly sampled merged PR awaiting code-quality review (Feature 6). */
export interface SpotCheckItem {
  id: number;
  /** Audit round the sample belongs to. */
  week_number: number;
  pr_number: number;
  pr_title: string | null;
  html_url: string | null;
  student_roll: string | null;
  student_name: string | null;
  status: SpotCheckStatus;
  /** Mandatory on the backend when status is "flagged". */
  notes: string | null;
  /** UTC ISO timestamps. */
  sampled_at: string;
  reviewed_at: string | null;
}

/* --------------------------------------------------------------- fetching */

async function serverFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    ...init,
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

/** For server components (App Router). */
export const api = {
  summary: () => serverFetch<PlatformSummary>("/api/summary"),
  leaderboard: (scope: "overall" | "week" = "overall", week?: number) =>
    serverFetch<LeaderboardResponse>(
      `/api/leaderboard?scope=${scope}${week ? `&week=${week}` : ""}`,
    ),
  students: (search?: string, sort?: string) =>
    serverFetch<StudentListResponse>(
      `/api/students?sort=${sort ?? "rank"}${search ? `&search=${encodeURIComponent(search)}` : ""}`,
    ),
  student: (roll: string) => serverFetch<StudentProfile>(`/api/students/${roll}`),
  curriculum: (week?: number, student?: string) =>
    serverFetch<CurriculumResponse>(
      `/api/curriculum${week ? `?week=${week}` : ""}${student ? `${week ? "&" : "?"}student=${student}` : ""}`,
    ),
  activity: (params: { student?: string; status?: string; page?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.student) q.set("student", params.student);
    if (params.status) q.set("status", params.status);
    if (params.page) q.set("page", String(params.page));
    const qs = q.toString();
    return serverFetch<ActivityResponse>(`/api/activity/prs${qs ? `?${qs}` : ""}`);
  },
};

/** For browser code — goes through the same-origin proxy (keeps cookies). */
export async function browserFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(
      (detail as { detail?: string }).detail ?? `Request failed (${res.status})`,
    );
  }
  return (await res.json()) as T;
}
