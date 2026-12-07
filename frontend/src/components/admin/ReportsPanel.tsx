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

  function exportStudents() {
    const rows = students.map((s) => ({
      roll_no: s.roll_no,
      full_name: s.full_name,
      exp_total: s.exp_total,
      merged_pr_count: s.merged_pr_count,
      completed_task_count: s.completed_task_count,
      progress_percent: s.progress_percent,
      last_merge_at: s.last_merge_at,
    }));
    download("dotset-students.csv", toCsv(rows));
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
          <h2 className="text-lg font-semibold">Reports</h2>
          <p className="text-xs text-muted">
            Cohort performance exports for review meetings — all figures come from
            the same verified tables the leaderboard uses.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={exportSummary}
            disabled={!summary}
            className="rounded-lg border border-edge bg-surface px-4 py-2.5 text-sm text-muted transition hover:text-foreground disabled:opacity-50"
          >
            Export summary CSV
          </button>
          <button
            onClick={exportStudents}
            disabled={students.length === 0}
            className="rounded-lg bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-50"
          >
            Export students CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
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
            <div key={String(label)} className="rounded-xl border border-edge bg-surface/50 px-4 py-3.5">
              <div className="text-xl font-bold">{value}</div>
              <div className="text-[11px] uppercase tracking-wider text-muted">
                {label}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-edge bg-surface/50 p-6">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">
          Cohort EXP by week
        </h3>
        <div className="mt-4">
          <ExpChart data={weeklyExp} />
        </div>
      </div>

      {/* Feature 2 — week deadline editor + on-time/late report */}
      <div className="rounded-2xl border border-edge bg-surface/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">
              Week deadlines &amp; punctuality
            </h3>
            <p className="mt-1 text-xs text-muted">
              Advisory only — a deadline labels completions on-time vs late; it never
              changes EXP or streaks.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted">
            Week
            <select
              value={selectedWeek}
              onChange={(e) => setSelectedWeek(Number(e.target.value))}
              className="rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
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

        <div className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-edge bg-surface/60 p-4">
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
              className="rounded-lg border border-edge bg-surface px-3 py-2 font-mono text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
            />
          </label>
          <button
            type="button"
            onClick={() => saveDeadline(dueInput || null)}
            disabled={saving || !dueInput}
            className="rounded-lg bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-50"
          >
            {saving ? "Saving…" : "Set deadline"}
          </button>
          <button
            type="button"
            onClick={() => saveDeadline(null)}
            disabled={saving || !currentDue}
            className="rounded-lg border border-edge bg-surface px-4 py-2.5 text-sm text-muted transition hover:text-foreground disabled:opacity-50"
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
          <div className="mt-4 overflow-x-auto">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold uppercase tracking-wider text-muted">
                Week {viewReport.week_number} report
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
                  viewReport.due_date
                    ? "border-orange-500/40 bg-orange-500/10 text-orange-300"
                    : "border-edge text-muted"
                }`}
              >
                {viewReport.due_date
                  ? `due ${formatDateTime(viewReport.due_date)}`
                  : "no deadline — nothing counts as late"}
              </span>
              {/* Feature 6 — frozen badge (UTC via format.ts) */}
              {snapshot && (
                <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-0.5 font-mono text-[11px] text-indigo-300">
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
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-300 transition hover:border-amber-400 hover:text-amber-200 disabled:opacity-50"
                  >
                    {freezing ? "Freezing…" : "Freeze Week Snapshot"}
                  </button>
                ) : (
                  /* Feature 6 — Live / Frozen standings toggle */
                  <div className="inline-flex overflow-hidden rounded-lg border border-edge">
                    <button
                      type="button"
                      onClick={() => setSnapshotView("live")}
                      className={`px-3 py-1.5 text-[11px] font-semibold transition ${
                        snapshotView === "live"
                          ? "bg-indigo-500/20 text-indigo-200"
                          : "text-muted hover:text-foreground"
                      }`}
                    >
                      Live
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnapshotView("frozen")}
                      className={`border-l border-edge px-3 py-1.5 text-[11px] font-semibold transition ${
                        snapshotView === "frozen"
                          ? "bg-indigo-500/20 text-indigo-200"
                          : "text-muted hover:text-foreground"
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
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wider text-muted">
                  <th className="py-2 pr-3">Roll</th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Completed</th>
                  <th className="py-2 pr-3">On-Time</th>
                  <th className="py-2 pr-3">Late</th>
                  <th className="py-2 pr-3">Activity</th>
                  <th className="py-2 pr-3 text-right">EXP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge/60">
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
        )}
      </div>

      {/* Feature 6 — random spot-check sampling */}
      <div className="rounded-2xl border border-edge bg-surface/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">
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
            className="rounded-lg bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2.5 text-sm font-semibold text-white transition disabled:opacity-50"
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
          <div className="mt-4 rounded-xl border border-edge bg-surface/60 px-4 py-8 text-center">
            <p className="text-sm text-muted">No PRs sampled yet.</p>
            <p className="mt-1 text-xs text-muted/70">
              “Sample 3 PRs” draws a random batch for week {selectedWeek}.
            </p>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-edge/60 rounded-xl border border-edge">
            {spotChecks.map((sc) => {
              const meta = SPOT_META[sc.status] ?? {
                label: sc.status,
                cls: "border-edge text-muted",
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
                          className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-300 transition hover:border-emerald-400 hover:text-emerald-200 disabled:opacity-50"
                        >
                          Pass
                        </button>
                        <button
                          type="button"
                          onClick={() => setFlaggingId(flaggingId === sc.id ? null : sc.id)}
                          disabled={reviewingId === sc.id}
                          aria-expanded={flaggingId === sc.id}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-300 transition hover:border-rose-400 hover:text-rose-200 disabled:opacity-50"
                        >
                          {flaggingId === sc.id ? "Cancel" : "Flag"}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Feature 6 — flagging requires an audited, non-blank note */}
                  {flaggingId === sc.id && (
                    <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/5 p-4">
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
                        className="mt-2 w-full rounded-xl border border-edge bg-surface-2/70 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500/60"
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
                            className="rounded-lg border border-edge px-3.5 py-2 text-xs font-medium text-muted transition hover:text-foreground disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => review(sc.id, "flagged", note.trim())}
                            disabled={reviewingId === sc.id || !note.trim()}
                            className="rounded-lg bg-rose-600/80 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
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

      <div className="overflow-hidden rounded-2xl border border-edge bg-surface/50">
        <div className="border-b border-edge bg-surface-2/50 px-5 py-3.5 text-sm font-semibold">
          Student performance table
        </div>
        <div className="divide-y divide-edge/70">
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
    </div>
  );
}
