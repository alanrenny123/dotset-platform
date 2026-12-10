"use client";

import { useEffect, useState } from "react";
import {
  browserFetch,
  type AdminWeek,
  type SpotCheckItem,
  type WeeklyReport,
  type WeeklySnapshot,
} from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { ExpChart } from "@/components/Charts";

/** Repo the cohort contributes to (spot-check PR links fall back to it). */
const REPO_URL = "https://github.com/StartwithDot/DATA_ENGINEERING_SPRINT-1";

/** Weekly PDF export filters — mirrors the backend `?filter=` values. */
type ExportFilter = "all" | "pending" | "completed_all" | "none_completed";
/** Scope picks Week N alone (`this_week`) or Weeks 1..N (`cumulative`). */
type ExportScope = "this_week" | "cumulative";

interface ExportOption {
  key: ExportFilter;
  label: string;
  description: string;
  /** Filters with a this-week / cumulative choice reveal these sub-options. */
  scoped?: boolean;
  defaultScope?: ExportScope;
}

const EXPORT_FILTERS: ExportOption[] = [
  {
    key: "all",
    label: "All Students",
    description: "Every enrolled student in the cohort.",
  },
  {
    key: "pending",
    label: "Students with Pending Tasks",
    description: "At least one task still pending.",
    scoped: true,
    defaultScope: "this_week",
  },
  {
    key: "completed_all",
    label: "Students Who Completed All Tasks",
    description: "Every task in the selected scope is done.",
    scoped: true,
    defaultScope: "this_week",
  },
  {
    key: "none_completed",
    label: "Students Who Haven't Completed Any Task",
    description: "Zero completed tasks in the selected scope.",
    scoped: true,
    defaultScope: "cumulative",
  },
];

/** Human label for a filter's scope pill (week numbers are dynamic). */
function scopeLabel(
  filter: ExportFilter,
  scope: ExportScope,
  weekNumber: number,
): string {
  if (filter === "none_completed") {
    return scope === "this_week"
      ? `This week only (0 tasks in Week ${weekNumber})`
      : `All weeks up to Week ${weekNumber} (0 tasks across Weeks 1–${weekNumber})`;
  }
  if (filter === "completed_all") {
    return scope === "this_week"
      ? `This week only (Week ${weekNumber})`
      : `All previous weeks + this week (Weeks 1–${weekNumber})`;
  }
  return scope === "this_week"
    ? `This week only (Week ${weekNumber})`
    : `Previous weeks + this week (Weeks 1–${weekNumber})`;
}

/** Feature 6 — spot-check status badges (backend computes the status). */
const SPOT_META: Record<string, { label: string; cls: string }> = {
  pending: { label: "Pending", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  passed: { label: "Passed", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
  flagged: { label: "Flagged", cls: "border-rose-500/40 bg-rose-500/10 text-rose-300" },
};

interface Student {
  roll_no: string;
  full_name: string;
  exp_total: number;
  merged_pr_count: number;
  completed_task_count: number;
  progress_percent: number;
  last_merge_at: string | null;
}

interface Summary {
  students: number;
  tasks: number;
  total_merged_prs: number;
  total_exp_awarded: number;
  completed_tasks: number;
  open_verification_items: number;
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(",")),
  ].join("\n");
}

function download(filename: string, content: string, mime = "text/csv") {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** UTC ISO -> value for <input type="datetime-local"> (pinned to UTC so the
 *  round-trip matches what format.ts displays). Client-only, no hydration. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())}`;
}

/** Feature 3 — inactivity radar labels (advisory; backend computes status). */
const ACTIVITY_META: Record<string, { label: string; text: string }> = {
  active: { label: "Active", text: "text-emerald-300" },
  slowing: { label: "Slowing", text: "text-amber-300" },
  at_risk: { label: "At-Risk", text: "text-rose-300" },
  unmapped: { label: "Unmapped", text: "text-slate-300" },
};

export default function ReportsPanel() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [weeklyExp, setWeeklyExp] = useState<{ week: string; exp: number }[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Feature 2 — week deadlines + punctuality report.
  const [weeks, setWeeks] = useState<AdminWeek[]>([]);
  const [selectedWeek, setSelectedWeek] = useState(1);
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [dueInput, setDueInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [deadlineMsg, setDeadlineMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Feature 6 — week snapshot freeze + random spot-check sampling.
  const [snapshot, setSnapshot] = useState<WeeklySnapshot | null>(null);
  const [snapshotView, setSnapshotView] = useState<"live" | "frozen">("live");
  const [freezing, setFreezing] = useState(false);
  const [freezeMsg, setFreezeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [spotChecks, setSpotChecks] = useState<SpotCheckItem[]>([]);
  const [sampling, setSampling] = useState(false);
  const [spotMsg, setSpotMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [flaggingId, setFlaggingId] = useState<number | null>(null);
  const [flagNotes, setFlagNotes] = useState<Record<number, string>>({});

  // Filtered weekly PDF export (Feature 2 report, one filter at a time).
  const [exportOpen, setExportOpen] = useState(false);
  const [exportWeek, setExportWeek] = useState(selectedWeek);
  const [exportFilter, setExportFilter] = useState<ExportFilter>("all");
  const [exportScope, setExportScope] = useState<ExportScope>("this_week");

  // Close the export dialog with Escape.
  useEffect(() => {
    if (!exportOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exportOpen]);

  // Weeks list (admin-only; the panel degrades quietly if it fails).
  useEffect(() => {
    browserFetch<AdminWeek[]>("/api/admin/weeks")
      .then(setWeeks)
      .catch(() => setWeeks([]));
  }, []);

  // Keep the editor input in sync with the selected week's stored deadline.
  useEffect(() => {
    const w = weeks.find((x) => x.week_number === selectedWeek);
    setDueInput(w?.due_date ? toLocalInput(w.due_date) : "");
    setDeadlineMsg(null);
  }, [weeks, selectedWeek]);

  // Weekly report for the selected week (includes On-Time / Late counts).
  useEffect(() => {
    browserFetch<WeeklyReport>(`/api/admin/reports/weekly/${selectedWeek}`)
      .then(setReport)
      .catch(() => setReport(null));
  }, [selectedWeek]);

  // Feature 6 — frozen snapshot for the selected week (null = not frozen).
  // Switching weeks always returns to the Live view first.
  useEffect(() => {
    setSnapshotView("live");
    setFreezeMsg(null);
    browserFetch<WeeklySnapshot | null>(`/api/admin/reports/weekly/${selectedWeek}/snapshot`)
      .then(setSnapshot)
      .catch(() => setSnapshot(null));
  }, [selectedWeek]);

  // Feature 6 — sampled PRs across all weeks (sample uses the selected week;
  // reviewed rows keep their place in the list).
  useEffect(() => {
    browserFetch<{ items: SpotCheckItem[] }>("/api/admin/spot-checks")
      .then((d) => setSpotChecks(d.items))
      .catch(() => setSpotChecks([]));
  }, []);

  useEffect(() => {
    Promise.all([
      browserFetch<Summary>("/api/summary"),
      browserFetch<{ items: Student[] }>("/api/leaderboard?scope=overall"),
    ])
      .then(([s, board]) => {
        setSummary(s);
        setStudents(board.items);
        // fetch weekly totals for the chart
        return Promise.all(
          Array.from({ length: 15 }, (_, i) =>
            browserFetch<{ items: { exp_total: number }[] }>(
              `/api/leaderboard?scope=week&week=${i + 1}`,
            ).then((r) => ({
              week: `W${i + 1}`,
              exp: r.items.reduce((sum, it) => sum + it.exp_total, 0),
            })),
          ),
        );
      })
      .then((weeks) => {
        if (weeks) setWeeklyExp(weeks.filter((w) => w.exp > 0));
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load reports"),
      );
  }, []);

  /** Open the dialog on the week currently selected in the panel. */
  function openExport() {
    setExportWeek(selectedWeek);
    setExportOpen(true);
  }

  /** Pick a filter and apply its spec default scope (none_completed = cumulative). */
  function selectExportFilter(option: ExportOption) {
    setExportFilter(option.key);
    if (option.scoped) {
      setExportScope(option.defaultScope ?? "this_week");
    } else {
      setExportScope("this_week");
    }
  }

  /** Download the chosen week/filter/scope as a real PDF (backend sets the
   *  Content-Disposition; the download attribute names the saved file). */
  function downloadWeeklyPdf() {
    const url = `/api/admin/reports/weekly/${exportWeek}/pdf?filter=${exportFilter}&scope=${exportScope}`;
    const a = document.createElement("a");
    a.href = url;
    a.download = `dotset-week-${exportWeek}-${exportFilter}-${exportScope}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setExportOpen(false);
  }

  function exportSummary() {
    if (!summary) return;
    const rows = [
      { metric: "students", value: summary.students },
      { metric: "tasks", value: summary.tasks },
      { metric: "total_merged_prs", value: summary.total_merged_prs },
      { metric: "total_exp_awarded", value: summary.total_exp_awarded },
      { metric: "completed_tasks", value: summary.completed_tasks },
      { metric: "open_verification_items", value: summary.open_verification_items },
    ];
    download("dotset-summary.csv", toCsv(rows));
  }

  /** Set (ISO local string) or clear (null) the selected week's deadline. */
  async function saveDeadline(due: string | null) {
    if (saving) return;
    setSaving(true);
    setDeadlineMsg(null);
    try {
      await browserFetch<AdminWeek>(`/api/admin/weeks/${selectedWeek}/deadline`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ due_date: due }),
      });
      // Refresh both views from the server — the UI never mutates locally.
      const [refreshedWeeks, refreshedReport] = await Promise.all([
        browserFetch<AdminWeek[]>("/api/admin/weeks"),
        browserFetch<WeeklyReport>(`/api/admin/reports/weekly/${selectedWeek}`),
      ]);
      setWeeks(refreshedWeeks);
      setReport(refreshedReport);
      setDeadlineMsg({
        ok: true,
        text: due ? `Deadline saved for week ${selectedWeek}` : `Deadline cleared for week ${selectedWeek}`,
      });
    } catch (err) {
      setDeadlineMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to save deadline",
      });
    } finally {
      setSaving(false);
    }
  }

  /** Feature 6 — freeze the selected week's standings (immutable copy). */
  async function freezeWeek() {
    if (freezing) return;
    setFreezing(true);
    setFreezeMsg(null);
    try {
      const snap = await browserFetch<WeeklySnapshot>(
        `/api/admin/reports/weekly/${selectedWeek}/freeze`,
        { method: "POST" },
      );
      setSnapshot(snap);
      setSnapshotView("frozen");
      setFreezeMsg({ ok: true, text: `Week ${selectedWeek} standings frozen` });
    } catch (err) {
      setFreezeMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Freeze failed",
      });
      // 409 (already frozen) — refresh so the Live/Frozen toggle appears.
      browserFetch<WeeklySnapshot | null>(
        `/api/admin/reports/weekly/${selectedWeek}/snapshot`,
      )
        .then((s) => {
          if (s) {
            setSnapshot(s);
            setSnapshotView("frozen");
          }
        })
        .catch(() => {});
    } finally {
      setFreezing(false);
    }
  }

  /** Re-read the spot-check list from the server (never mutate locally). */
  async function refreshSpots() {
    try {
      const d = await browserFetch<{ items: SpotCheckItem[] }>("/api/admin/spot-checks");
      setSpotChecks(d.items);
    } catch {
      // keep whatever is on screen; the next action retries
    }
  }

  /** Feature 6 — draw 3 random merged PRs for the selected week. */
  async function sampleThree() {
    if (sampling) return;
    setSampling(true);
    setSpotMsg(null);
    try {
      const res = await browserFetch<{ items: SpotCheckItem[] }>(
        "/api/admin/spot-checks/sample",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ week_number: selectedWeek, count: 3 }),
        },
      );
      setSpotMsg(
        res.items.length > 0
          ? {
              ok: true,
              text: `Sampled ${res.items.length} PR${res.items.length === 1 ? "" : "s"} for review`,
            }
          : { ok: false, text: "No unsampled merged PRs left — the pool is exhausted" },
      );
      await refreshSpots();
    } catch (err) {
      setSpotMsg({ ok: false, text: err instanceof Error ? err.message : "Sampling failed" });
    } finally {
      setSampling(false);
    }
  }

  /** Feature 6 — record the verdict. Flagging requires a non-blank note
   *  (the backend answers 400 without one, and the button stays disabled). */
  async function review(id: number, status: "passed" | "flagged", notes?: string) {
    setReviewingId(id);
    setSpotMsg(null);
    try {
      await browserFetch<SpotCheckItem>(`/api/admin/spot-checks/${id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, notes: notes ?? null }),
      });
      setFlaggingId(null);
      setFlagNotes((p) => {
        const next = { ...p };
        delete next[id];
        return next;
      });
      await refreshSpots();
    } catch (err) {
      setSpotMsg({ ok: false, text: err instanceof Error ? err.message : "Review failed" });
    } finally {
      setReviewingId(null);
    }
  }

  const currentDue = weeks.find((w) => w.week_number === selectedWeek)?.due_date ?? null;

  // Feature 6 — which standings the table shows: the immutable frozen copy
  // or the live report. The toggle only exists once a snapshot does.
  const viewReport: WeeklyReport | null =
    snapshotView === "frozen" && snapshot ? snapshot.rows : report;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-extrabold tracking-tight">Reports</h2>
          <p className="text-xs text-muted">
            Cohort performance exports for review meetings — all figures come from
            the same verified tables the leaderboard uses.
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <button
            onClick={exportSummary}
            disabled={!summary}
            className="flex-1 rounded-lg border-2 border-ink bg-card px-4 py-2.5 text-sm font-bold text-muted transition hover:text-foreground disabled:opacity-50 sm:flex-none"
          >
            Export summary CSV
          </button>
          <button
            onClick={openExport}
            disabled={!report}
            className="sticker-btn flex-1 bg-butter px-4 py-2.5 text-sm font-bold text-ink disabled:opacity-50 sm:flex-none"
          >
            Export Report (PDF)
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border-2 border-rose-500 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-400">
          {error}
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {[
            ["Students", summary.students],
            ["Tasks", summary.tasks],
            ["Merged PRs", summary.total_merged_prs],
            ["EXP awarded", summary.total_exp_awarded],
            ["Verified completions", summary.completed_tasks],
            ["Awaiting verification", summary.open_verification_items],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-2xl border-2 border-ink bg-card px-4 py-3.5">
              <div className="text-xl font-bold">{value}</div>
              <div className="text-[11px] uppercase tracking-wider text-muted">
                {label}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="sticker-card bg-card p-5 sm:p-6">
        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-soft">
          Cohort EXP by week
        </h3>
        <div className="mt-4">
          <ExpChart data={weeklyExp} />
        </div>
      </div>

      {/* Feature 2 — week deadline editor + on-time/late report */}
      <div className="sticker-card bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-soft">
              Week deadlines &amp; punctuality
            </h3>
            <p className="mt-1 text-xs text-muted">
              Advisory only — a deadline labels completions on-time vs late; it never
              changes EXP or streaks.
            </p>
          </div>
          <label className="flex w-full flex-col items-start gap-1.5 text-xs text-muted sm:w-auto sm:flex-row sm:items-center sm:gap-2">
            Week
            <select
              value={selectedWeek}
              onChange={(e) => setSelectedWeek(Number(e.target.value))}
              className="w-full min-w-0 max-w-full rounded-lg border-2 border-ink bg-card px-4 py-2 text-sm font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/50 sm:w-auto"
            >
              {(weeks.length > 0 ? weeks : [{ week_number: 1, title: "Week 1", due_date: null }]).map(
                (w) => (
                  <option key={w.week_number} value={w.week_number}>
                    W{w.week_number} — {w.title}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border-2 border-ink bg-card p-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">
              Current deadline
            </div>
            <div
              className={`mt-1 font-mono text-sm ${currentDue ? "text-orange-300" : "text-muted"}`}
            >
              {currentDue ? formatDateTime(currentDue) : "No deadline set"}
            </div>
          </div>
          <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wider text-muted">
            New deadline (UTC)
            <input
              type="datetime-local"
              value={dueInput}
              onChange={(e) => setDueInput(e.target.value)}
              className="rounded-lg border-2 border-ink bg-card px-4 py-2 font-mono text-sm font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
            />
          </label>
          <button
            type="button"
            onClick={() => saveDeadline(dueInput || null)}
            disabled={saving || !dueInput}
            className="sticker-btn bg-butter px-4 py-2 text-sm font-bold text-ink disabled:opacity-50"
          >
            {saving ? "Saving…" : "Set deadline"}
          </button>
          <button
            type="button"
            onClick={() => saveDeadline(null)}
            disabled={saving || !currentDue}
            className="rounded-lg border-2 border-ink bg-card px-4 py-2 text-sm font-bold text-muted transition hover:text-foreground disabled:opacity-50"
          >
            Clear
          </button>
          {deadlineMsg && (
            <span
              className={`text-xs ${deadlineMsg.ok ? "text-emerald-300" : "text-rose-300"}`}
            >
              {deadlineMsg.text}
            </span>
          )}
        </div>

        {viewReport && (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2 pb-1.5 pr-1 text-xs">
              <span className="font-semibold uppercase tracking-wider text-muted">
                Week {viewReport.week_number} report
              </span>
              <span
                className={`rounded-full border-2 border-ink px-2.5 py-0.5 font-mono text-[11px] ${
                  viewReport.due_date
                    ? "bg-butter-tint text-ink"
                    : "text-ink-soft"
                }`}
              >
                {viewReport.due_date
                  ? `due ${formatDateTime(viewReport.due_date)}`
                  : "no deadline — nothing counts as late"}
              </span>
              {/* Feature 6 — frozen badge (UTC via format.ts) */}
              {snapshot && (
                <span className="rounded-full border-2 border-ink bg-grape-tint px-2.5 py-0.5 font-mono text-[11px] text-ink">
                  Frozen at {formatDateTime(snapshot.frozen_at)}
                  {snapshot.frozen_by ? ` · ${snapshot.frozen_by}` : ""}
                </span>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {!snapshot ? (
                  <button
                    type="button"
                    onClick={freezeWeek}
                    disabled={freezing}
                    className="sticker-btn bg-butter px-4 py-2 text-sm font-bold text-ink disabled:opacity-50"
                  >
                    {freezing ? "Freezing…" : "Freeze Week Snapshot"}
                  </button>
                ) : (
                  /* Feature 6 — Live / Frozen standings toggle */
                  <div className="inline-flex overflow-hidden rounded-lg border-2 border-ink">
                    <button
                      type="button"
                      onClick={() => setSnapshotView("live")}
                      className={`px-4 py-2 text-sm font-bold transition ${
                        snapshotView === "live"
                          ? "bg-butter text-ink"
                          : "text-ink-soft hover:text-ink"
                      }`}
                    >
                      Live
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnapshotView("frozen")}
                      className={`border-l-[3px] border-ink px-4 py-2 text-sm font-bold transition ${
                        snapshotView === "frozen"
                          ? "bg-butter text-ink"
                          : "text-ink-soft hover:text-ink"
                      }`}
                    >
                      Frozen
                    </button>
                  </div>
                )}
                {freezeMsg && (
                  <span
                    className={`text-[11px] ${freezeMsg.ok ? "text-emerald-300" : "text-rose-300"}`}
                  >
                    {freezeMsg.text}
                  </span>
                )}
              </div>
            </div>
            {snapshotView === "frozen" && snapshot && (
              <p className="mb-2 text-[11px] text-muted">
                Standings as recorded when the week was frozen — later activity never
                rewrites this view.
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b-2 border-ink text-left text-[11px] uppercase tracking-wider text-muted">
                    <th className="py-2 pr-3">Roll</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Completed</th>
                    <th className="py-2 pr-3">On-Time</th>
                    <th className="py-2 pr-3">Late</th>
                    <th className="py-2 pr-3">Activity</th>
                    <th className="py-2 pr-3 text-right">EXP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {viewReport.rows.map((r) => (
                    <tr key={r.roll_no}>
                      <td className="py-2 pr-3 font-mono font-semibold text-indigo-300">
                        {r.roll_no}
                      </td>
                      <td className="max-w-[12rem] truncate py-2 pr-3">{r.full_name}</td>
                      <td className="py-2 pr-3 font-mono text-muted">
                        {r.completed_tasks}
                      </td>
                      <td className="py-2 pr-3 font-mono text-emerald-300">
                        {r.on_time_count}
                      </td>
                      <td
                        className={`py-2 pr-3 font-mono ${
                          r.late_count > 0 ? "text-orange-300" : "text-muted"
                        }`}
                      >
                        {r.late_count}
                      </td>
                      {/* Feature 3 — inactivity radar per student */}
                      <td className="py-2 pr-3">
                        <span
                          className={`text-xs font-semibold ${
                            ACTIVITY_META[r.activity_status]?.text ?? "text-muted"
                          }`}
                        >
                          {ACTIVITY_META[r.activity_status]?.label ?? r.activity_status}
                        </span>
                        <span className="ml-1.5 font-mono text-[10px] text-muted">
                          {r.days_since_last_activity !== null
                            ? `${r.days_since_last_activity}d`
                            : "—"}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{r.exp_earned}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Feature 6 — random spot-check sampling */}
      <div className="sticker-card bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-soft">
              Random spot-check sampling
            </h3>
            <p className="mt-1 text-xs text-muted">
              Draws merged PRs (mapped students first) for a code-quality read —
              advisory only, never touches EXP, task credit or streaks. The same PR
              is never sampled twice.
            </p>
          </div>
          <button
            type="button"
            onClick={sampleThree}
            disabled={sampling}
            className="sticker-btn bg-butter px-4 py-2 text-sm font-bold text-ink disabled:opacity-50"
          >
            {sampling ? "Sampling…" : "Sample 3 PRs"}
          </button>
        </div>

        {spotMsg && (
          <p className={`mt-3 text-xs ${spotMsg.ok ? "text-emerald-300" : "text-rose-300"}`}>
            {spotMsg.text}
          </p>
        )}

        {spotChecks.length === 0 ? (
          <div className="mt-4 rounded-2xl border-2 border-ink bg-card px-4 py-8 text-center">
            <p className="text-sm text-muted">No PRs sampled yet.</p>
            <p className="mt-1 text-xs text-muted/70">
              “Sample 3 PRs” draws a random batch for week {selectedWeek}.
            </p>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-rule rounded-xl border-2 border-ink">
            {spotChecks.map((sc) => {
              const meta = SPOT_META[sc.status] ?? {
                label: sc.status,
                cls: "border-ink text-ink-soft",
              };
              const note = flagNotes[sc.id] ?? "";
              return (
                <li key={sc.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <a
                          href={sc.html_url ?? `${REPO_URL}/pull/${sc.pr_number}`}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono font-semibold text-indigo-400 hover:text-indigo-300"
                        >
                          PR #{sc.pr_number} ↗
                        </a>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${meta.cls}`}
                        >
                          {meta.label}
                        </span>
                        <span className="font-mono text-muted">W{sc.week_number}</span>
                        {sc.student_roll ? (
                          <span className="text-muted">
                            <span className="font-mono font-semibold text-foreground">
                              {sc.student_roll}
                            </span>
                            {" · "}
                            {sc.student_name}
                          </span>
                        ) : (
                          <span className="text-amber-300/80">unmapped author</span>
                        )}
                      </div>
                      {sc.pr_title && (
                        <p className="mt-1 truncate text-xs text-muted/70" title={sc.pr_title}>
                          {sc.pr_title}
                        </p>
                      )}
                      <p className="mt-1 text-[11px] text-muted">
                        sampled {formatDateTime(sc.sampled_at)}
                        {sc.reviewed_at ? ` · reviewed ${formatDateTime(sc.reviewed_at)}` : ""}
                      </p>
                      {sc.notes && (
                        <p className="mt-1 text-xs italic text-muted">“{sc.notes}”</p>
                      )}
                    </div>

                    {sc.status === "pending" && (
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          onClick={() => review(sc.id, "passed")}
                          disabled={reviewingId === sc.id}
                          className="rounded-full border-2 border-ink bg-mint-tint px-4 py-2 text-sm font-bold text-ink transition hover:bg-mint disabled:opacity-50"
                        >
                          Pass
                        </button>
                        <button
                          type="button"
                          onClick={() => setFlaggingId(flaggingId === sc.id ? null : sc.id)}
                          disabled={reviewingId === sc.id}
                          aria-expanded={flaggingId === sc.id}
                          className="rounded-full border-2 border-ink bg-rose-500/10 px-4 py-2 text-sm font-bold text-rose-400 transition hover:bg-rose-500/20 disabled:opacity-50"
                        >
                          {flaggingId === sc.id ? "Cancel" : "Flag"}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Feature 6 — flagging requires an audited, non-blank note */}
                  {flaggingId === sc.id && (
                    <div className="mt-3 rounded-2xl border-2 border-rose-500 bg-rose-500/5 p-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                        Flag PR #{sc.pr_number}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        A non-blank note is required — it is written to the audit log
                        together with the PR and student context.
                      </p>
                      <textarea
                        value={note}
                        onChange={(e) =>
                          setFlagNotes((p) => ({ ...p, [sc.id]: e.target.value }))
                        }
                        rows={2}
                        placeholder="Required — what looks wrong with this PR?"
                        className="mt-2 w-full rounded-xl border-2 border-ink bg-card px-4 py-2 text-sm font-bold outline-none focus:border-rose-500/60"
                      />
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-muted">
                          {note.trim()
                            ? "Ready — the note will be audited."
                            : "A note is required to flag."}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setFlaggingId(null)}
                            disabled={reviewingId === sc.id}
                            className="rounded-lg border-2 border-ink px-4 py-2 text-sm font-bold text-muted transition hover:text-foreground disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => review(sc.id, "flagged", note.trim())}
                            disabled={reviewingId === sc.id || !note.trim()}
                            className="sticker-btn bg-rose-500 px-4 py-2 text-sm font-bold text-paper disabled:opacity-50"
                          >
                            {reviewingId === sc.id ? "Flagging…" : "Confirm flag"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="sticker-card overflow-hidden bg-card">
        <div className="border-b-[3px] border-ink bg-paper-deep px-5 py-3.5 text-sm font-semibold">
          Student performance table
        </div>
        <div className="divide-y divide-rule">
          {students.map((s) => (
            <div
              key={s.roll_no}
              className="grid grid-cols-2 gap-3 px-5 py-3 text-sm sm:grid-cols-6"
            >
              <div className="font-mono font-semibold text-indigo-300">
                {s.roll_no}
              </div>
              <div className="col-span-1 truncate sm:col-span-2">{s.full_name}</div>
              <div className="font-mono text-muted">
                {s.merged_pr_count} PRs
              </div>
              <div className="font-mono text-muted">
                {s.completed_task_count} tasks
              </div>
              <div className="font-mono font-bold sm:text-right">
                {s.exp_total} EXP
              </div>
            </div>
          ))}
        </div>
      </div>

      {exportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-3 py-6 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-pdf-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExportOpen(false);
          }}
        >
          <div className="sticker-card max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain bg-card p-4 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="eyebrow">Export report</p>
                <h3
                  id="export-pdf-title"
                  className="mt-1 font-display text-2xl font-extrabold tracking-tight"
                >
                  Week {exportWeek} PDF
                </h3>
                <p className="mt-1 text-xs text-muted">
                  {exportWeek === selectedWeek && report?.week_title
                    ? `${report.week_title} · `
                    : ""}
                  landscape A4 · Excel-style grid
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                aria-label="Close export options"
                className="rounded-lg border-2 border-ink px-2.5 py-1 text-sm font-bold text-ink-soft transition hover:text-ink"
              >
                ✕
              </button>
            </div>

            <label className="mt-4 flex flex-col items-stretch justify-between gap-1.5 text-xs font-semibold text-muted sm:flex-row sm:items-center sm:gap-3">
              Report week
              <select
                value={exportWeek}
                onChange={(e) => setExportWeek(Number(e.target.value))}
                className="w-full rounded-lg border-2 border-ink bg-card px-4 py-2 text-sm font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/50 sm:w-auto"
              >
                {(weeks.length > 0
                  ? weeks
                  : Array.from({ length: 15 }, (_, i) => ({
                      week_number: i + 1,
                      title: `Week ${i + 1}`,
                    }))
                ).map((w) => (
                  <option key={w.week_number} value={w.week_number}>
                    Week {w.week_number} — {w.title}
                  </option>
                ))}
              </select>
            </label>

            <div className="mt-4 space-y-2">
              {EXPORT_FILTERS.map((opt) => {
                const active = exportFilter === opt.key;
                return (
                  <div key={opt.key}>
                    <button
                      type="button"
                      onClick={() => selectExportFilter(opt)}
                      aria-pressed={active}
                      className={`flex w-full items-start gap-3 rounded-xl border-2 border-ink px-4 py-3 text-left transition ${
                        active
                          ? "bg-sky-tint"
                          : "bg-card hover:bg-butter-tint/50"
                      }`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 border-ink ${
                          active ? "bg-butter" : "bg-card"
                        }`}
                        aria-hidden="true"
                      >
                        {active && (
                          <span className="h-1.5 w-1.5 rounded-full bg-ink" />
                        )}
                      </span>
                      <span>
                        <span className="block text-sm font-bold text-ink">
                          {opt.label}
                        </span>
                        <span className="mt-0.5 block text-xs text-ink-soft">
                          {opt.description}
                        </span>
                      </span>
                    </button>

                    {active && opt.scoped && (
                      <div
                        role="radiogroup"
                        aria-label={`${opt.label} scope`}
                        className="mt-2 ml-7 space-y-1.5"
                      >
                        {(["this_week", "cumulative"] as ExportScope[]).map(
                          (sc) => {
                            const scActive = exportScope === sc;
                            return (
                              <button
                                key={sc}
                                type="button"
                                onClick={() => setExportScope(sc)}
                                aria-pressed={scActive}
                                className={`flex w-full items-center gap-2 rounded-lg border-2 border-ink px-3 py-2 text-left text-xs font-semibold transition ${
                                  scActive
                                    ? "bg-butter-tint text-ink"
                                    : "bg-card text-ink-soft hover:text-ink"
                                }`}
                              >
                                <span
                                  className={`inline-flex h-3 w-3 shrink-0 items-center justify-center rounded-full border-2 border-ink ${
                                    scActive ? "bg-butter" : "bg-card"
                                  }`}
                                  aria-hidden="true"
                                >
                                  {scActive && (
                                    <span className="h-1 w-1 rounded-full bg-ink" />
                                  )}
                                </span>
                                {scopeLabel(opt.key, sc, exportWeek)}
                              </button>
                            );
                          },
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-6 flex w-full flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                className="flex-1 rounded-lg border-2 border-ink bg-card px-4 py-2.5 text-sm font-bold text-muted transition hover:text-ink sm:flex-none"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={downloadWeeklyPdf}
                className="sticker-btn flex-1 bg-butter px-5 py-2.5 text-sm font-bold text-ink sm:flex-none"
              >
                Download PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
