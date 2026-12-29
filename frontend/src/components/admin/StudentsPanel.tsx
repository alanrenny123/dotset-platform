"use client";

import { useCallback, useEffect, useState } from "react";
import {
  browserFetch,
  type ActivityStatus,
  type AdminStudent,
  type AdminStudentsResponse,
} from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";

/** Feature 3 — colour system for the inactivity radar (advisory only). */
const STATUS_META: Record<
  ActivityStatus,
  { label: string; badge: string; dot: string }
> = {
  active: {
    label: "Active",
    badge: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    dot: "bg-emerald-400",
  },
  slowing: {
    label: "Slowing",
    badge: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    dot: "bg-amber-400",
  },
  at_risk: {
    label: "At-Risk",
    badge: "border-rose-500/40 bg-rose-500/10 text-rose-300",
    dot: "bg-rose-400",
  },
  unmapped: {
    label: "Unmapped",
    badge: "border-slate-500/40 bg-slate-500/10 text-slate-300",
    dot: "bg-slate-400",
  },
};

type Filter = "all" | ActivityStatus;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "at_risk", label: "At-Risk" },
  { key: "slowing", label: "Slowing" },
  { key: "active", label: "Active" },
  { key: "unmapped", label: "Unmapped" },
];

const RADAR_ORDER: ActivityStatus[] = ["active", "slowing", "at_risk", "unmapped"];

function StatusBadge({ status }: { status: ActivityStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${meta.badge}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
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

/** Feature 4 — format-compliance badge: % when post-cutoff PRs exist,
 *  "Grandfathered" when only pre-cutoff PRs exist, — when none at all. */
function ComplianceBadge({ s }: { s: AdminStudent }) {
  if (s.compliance_percent !== null) {
    const full = s.compliance_percent === 100;
    return (
      <div className="flex flex-col gap-0.5">
        <span
          className={`inline-flex w-fit items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${
            full
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : "border-amber-500/40 bg-amber-500/10 text-amber-300"
          }`}
        >
          {s.compliance_percent}%
        </span>
        <span className="font-mono text-[10px] text-muted">
          {s.compliant_prs}✓ {s.non_compliant_prs}✗ scored
        </span>
      </div>
    );
  }
  if (s.grandfathered_prs > 0) {
    return (
      <span className="inline-flex w-fit items-center rounded-full border-2 border-ink bg-paper-deep px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-soft">
        Grandfathered
      </span>
    );
  }
  return <span className="font-mono text-xs text-muted">—</span>;
}

export default function StudentsPanel() {
  const [data, setData] = useState<AdminStudentsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [filter, setFilter] = useState<Filter>("all");

  // Feature 4 — format-compliance cutoff editor.
  const [cutoffInput, setCutoffInput] = useState("");
  const [cutoffSaving, setCutoffSaving] = useState(false);
  const [cutoffMsg, setCutoffMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Manual task credit (POST /api/admin/corrections)
  const [tasks, setTasks] = useState<{ id: number; task_id: string; name: string; week: number }[]>([]);
  const [creditStudentId, setCreditStudentId] = useState<string>("");
  const [creditTaskId, setCreditTaskId] = useState<string>("");
  const [creditReason, setCreditReason] = useState("");
  const [creditSaving, setCreditSaving] = useState(false);
  const [creditMsg, setCreditMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [d, t] = await Promise.all([
        browserFetch<AdminStudentsResponse>("/api/admin/students"),
        browserFetch<{ tasks: { id: number; task_id: string; name: string; week: number }[] }>("/api/admin/tasks"),
      ]);
      setData(d);
      setTasks(t.tasks);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load students");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Keep the cutoff input in sync with the stored value after every reload.
  useEffect(() => {
    const iso = data?.compliance_cutoff_at;
    setCutoffInput(iso ? toLocalInput(iso) : "");
  }, [data?.compliance_cutoff_at]);

  /** Set (UTC datetime-local string) or clear (null) the compliance cutoff. */
  async function saveCutoff(value: string | null) {
    if (cutoffSaving) return;
    setCutoffSaving(true);
    setCutoffMsg(null);
    try {
      await browserFetch<{ ok: boolean; compliance_cutoff_at: string | null }>(
        "/api/admin/compliance/cutoff",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ compliance_cutoff_at: value }),
        },
      );
      // Refresh from the server — the UI never mutates counts locally.
      await load();
      setCutoffMsg({
        ok: true,
        text: value ? "Cutoff saved" : "Cutoff cleared — every PR is grandfathered",
      });
    } catch (err) {
      setCutoffMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to save cutoff",
      });
    } finally {
      setCutoffSaving(false);
    }
  }

  async function save(student: AdminStudent) {
    const value = drafts[student.id] ?? student.github_username ?? "";
    setSaving(student.id);
    setError(null);
    try {
      await browserFetch(`/api/admin/students/${student.id}/mapping`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          github_username: value.trim() || null,
          reason: "set from operations console",
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Mapping update failed");
    } finally {
      setSaving(null);
    }
  }

  const students = data?.students ?? [];
  const counts = data?.activity_counts;
  const visible =
    filter === "all" ? students : students.filter((s) => s.activity_status === filter);

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-sm text-muted">
        Map GitHub usernames to students. A username can belong to only one student;
        every change is written to the audit log and re-attaches that author&apos;s
        existing pull requests.
      </div>

      {error && (
        <div className="rounded-2xl border-2 border-rose-500 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-400">
          {error}
        </div>
      )}

      {/* Feature 3 — Activity Radar summary strip */}
      {data && (
        <div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {RADAR_ORDER.map((status) => (
              <div
                key={status}
                className="rounded-2xl border-2 border-ink bg-card px-4 py-3"
              >
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${STATUS_META[status].dot}`}
                  />
                  <span className="text-[11px] uppercase tracking-wider text-muted">
                    {STATUS_META[status].label}
                  </span>
                </div>
                <div className="mt-1 font-mono text-xl font-bold">
                  {counts?.[status] ?? 0}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted">
            Activity Radar — computed from existing pull requests and task credits only
            (no GitHub calls). Advisory: it never changes EXP, streaks or deadlines.
          </p>
        </div>
      )}

      {/* Feature 4 — format compliance cutoff */}
      {data && (
        <div className="rounded-2xl border-2 border-ink bg-card px-4 py-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted">
                Format compliance cutoff
              </div>
              <div className="mt-1 text-sm">
                {data.compliance_cutoff_at ? (
                  <>
                    Scored from{" "}
                    <span className="font-mono">
                      {formatDateTime(data.compliance_cutoff_at)}
                    </span>
                  </>
                ) : (
                  <span className="text-muted">
                    No cutoff set — every merged PR is grandfathered
                  </span>
                )}
              </div>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <input
                type="datetime-local"
                aria-label="Compliance cutoff (UTC)"
                value={cutoffInput}
                onChange={(e) => {
                  setCutoffInput(e.target.value);
                  setCutoffMsg(null);
                }}
                className="w-full min-w-0 rounded-lg border-2 border-ink bg-card px-3 py-2 font-mono text-sm font-bold outline-none focus:border-indigo-500/60 sm:w-auto sm:px-4"
              />
              <button
                type="button"
                onClick={() => saveCutoff(cutoffInput || null)}
                disabled={cutoffSaving}
                className="sticker-btn shrink-0 bg-butter px-4 py-2.5 text-sm font-bold text-ink disabled:opacity-50"
              >
                {cutoffSaving ? "Saving…" : "Set cutoff"}
              </button>
              <button
                type="button"
                onClick={() => saveCutoff(null)}
                disabled={cutoffSaving || !data.compliance_cutoff_at}
                className="shrink-0 rounded-lg border-2 border-ink px-4 py-2.5 text-sm font-bold text-muted transition hover:text-foreground disabled:opacity-40"
              >
                Clear
              </button>
            </div>
          </div>
          {cutoffMsg && (
            <p
              className={`mt-2 text-xs ${cutoffMsg.ok ? "text-emerald-300" : "text-rose-300"}`}
              role="status"
            >
              {cutoffMsg.text}
            </p>
          )}
          <p className="mt-2 text-[11px] text-muted">
            Advisory — PRs merged before the cutoff keep their historical
            formatting (never penalized); only later PRs are scored on declaring
            a curriculum task id in the title or commits. It never changes EXP,
            streaks or deadlines.
          </p>
        </div>
      )}

      {/* Manual task credit (audited in manual_task_corrections + audit_logs) */}
      {data && tasks.length > 0 && (
        <div className="sticker-card bg-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Manual task credit
          </div>
          <p className="mt-1 text-xs text-muted">
            Credit a missed curriculum task for any student (recorded in the audit log; does not alter PR EXP).
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1.4fr_1.4fr_auto]">
            <select
              aria-label="Select student for manual credit"
              value={creditStudentId}
              onChange={(e) => {
                setCreditStudentId(e.target.value);
                setCreditMsg(null);
              }}
              className="w-full min-w-0 rounded-lg border-2 border-ink bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-indigo-500/60"
            >
              <option value="">Select student…</option>
              {data.students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.roll_no} — {s.full_name}
                </option>
              ))}
            </select>
            <select
              aria-label="Select task for manual credit"
              value={creditTaskId}
              onChange={(e) => {
                setCreditTaskId(e.target.value);
                setCreditMsg(null);
              }}
              className="w-full min-w-0 rounded-lg border-2 border-ink bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-indigo-500/60"
            >
              <option value="">Select task…</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  W{t.week} · {t.task_id} — {t.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Reason for manual credit"
              value={creditReason}
              onChange={(e) => {
                setCreditReason(e.target.value);
                setCreditMsg(null);
              }}
              placeholder="Reason (e.g. Completed in earlier PR)"
              className="w-full min-w-0 rounded-lg border-2 border-ink bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-indigo-500/60"
            />
            <button
              type="button"
              disabled={creditSaving || !creditStudentId || !creditTaskId || !creditReason.trim()}
              onClick={async () => {
                if (creditSaving) return;
                setCreditSaving(true);
                setCreditMsg(null);
                try {
                  await browserFetch<{ ok: boolean }>("/api/admin/corrections", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      student_id: Number(creditStudentId),
                      task_id: Number(creditTaskId),
                      action: "add",
                      reason: creditReason.trim(),
                    }),
                  });
                  const st = data.students.find((x) => x.id === Number(creditStudentId));
                  const tk = tasks.find((x) => x.id === Number(creditTaskId));
                  await load();
                  setCreditReason("");
                  setCreditTaskId("");
                  setCreditMsg({
                    ok: true,
                    text: `Credited ${tk?.task_id ?? "task"} for ${st?.roll_no ?? "student"}`,
                  });
                } catch (err) {
                  setCreditMsg({
                    ok: false,
                    text: err instanceof Error ? err.message : "Failed to credit task",
                  });
                } finally {
                  setCreditSaving(false);
                }
              }}
              className="sticker-btn shrink-0 bg-butter px-4 py-2 text-sm font-bold text-ink disabled:opacity-50"
            >
              {creditSaving ? "Crediting…" : "Credit Task"}
            </button>
          </div>
          {creditMsg && (
            <p
              className={`mt-2 text-xs ${creditMsg.ok ? "text-emerald-300" : "text-rose-300"}`}
              role="status"
            >
              {creditMsg.text}
            </p>
          )}
        </div>
      )}

      {data && data.unmapped_github_accounts.length > 0 && (
        <div className="rounded-2xl border-2 border-ink bg-butter-tint px-4 py-3 text-sm text-ink">
          <strong>Unmapped contributors with merged PRs:</strong>{" "}
          {data.unmapped_github_accounts.map((u) => `@${u}`).join(", ")} — their work is
          parked in the verification queue until mapped.
        </div>
      )}

      {/* Feature 3 — filter pills */}
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => {
          const n =
            f.key === "all" ? students.length : (counts?.[f.key as ActivityStatus] ?? 0);
          const active = filter === f.key;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={active}
              className={`rounded-full border-2 border-ink px-4 py-2.5 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 ${
                active
                  ? "bg-sky-tint text-ink"
                  : "bg-card text-ink-soft hover:text-ink"
              }`}
            >
              {f.label}{" "}
              <span className="font-mono text-[11px] opacity-80">{n}</span>
            </button>
          );
        })}
      </div>

      <div className="sticker-card overflow-hidden bg-card">
        <div className="hidden grid-cols-[80px_1fr_210px_175px_110px_80px_70px] gap-4 border-b-[3px] border-ink bg-paper-deep px-5 py-3.5 text-xs font-semibold uppercase tracking-wider text-muted md:grid">
          <div>Roll</div>
          <div>Name</div>
          <div>GitHub username</div>
          <div>Activity</div>
          <div>Compliance</div>
          <div className="text-right">EXP</div>
          <div className="text-right">Rank</div>
        </div>

        <div className="divide-y divide-rule">
          {visible.map((s) => (
            <div
              key={s.id}
              className="flex flex-col gap-3 px-4 py-4 md:grid md:grid-cols-[80px_1fr_210px_175px_110px_80px_70px] md:items-center md:gap-4 md:px-5 md:py-3.5"
            >
              {/* Mobile header: Roll + Name on left, EXP & Rank pills on right */}
              <div className="flex items-start justify-between gap-3 md:contents">
                <div className="flex items-baseline gap-2.5 md:contents">
                  <div className="font-mono text-sm font-semibold text-indigo-300">
                    {s.roll_no}
                  </div>
                  <div>
                    <div className="text-sm font-medium">{s.full_name}</div>
                    <div className="text-[11px] text-muted">
                      {s.merged_pr_count} PRs · {s.completed_task_count} tasks
                      {s.mapping_confidence && ` · ${s.mapping_confidence}`}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 md:hidden">
                  <span className="rounded-full border-2 border-ink bg-butter px-2.5 py-0.5 font-mono text-xs font-bold text-ink">
                    {s.exp_total} EXP
                  </span>
                  <span className="rounded-full border-2 border-ink bg-paper-deep px-2.5 py-0.5 font-mono text-xs font-bold text-ink">
                    #{s.rank ?? "—"}
                  </span>
                </div>
              </div>

              {/* GitHub username + Set */}
              <div className="flex gap-2">
                <input
                  value={drafts[s.id] ?? s.github_username ?? ""}
                  onChange={(e) =>
                    setDrafts((d) => ({ ...d, [s.id]: e.target.value }))
                  }
                  placeholder="unmapped"
                  className="w-full min-w-0 rounded-lg border-2 border-ink bg-card px-4 py-2 font-mono text-sm font-bold outline-none focus:border-indigo-500/60"
                />
                <button
                  onClick={() => save(s)}
                  disabled={saving === s.id}
                  className="sticker-btn shrink-0 bg-butter px-4 py-2.5 text-sm font-bold text-ink disabled:opacity-50"
                >
                  {saving === s.id ? "…" : "Set"}
                </button>
              </div>

              {/* Mobile status row: Activity + Compliance side-by-side; Desktop: separate grid columns */}
              <div className="flex flex-wrap items-center justify-between gap-2 md:contents">
                {/* Feature 3 — colour-coded status + idle days + last activity */}
                <div className="flex flex-col gap-0.5">
                  <StatusBadge status={s.activity_status} />
                  <span className="font-mono text-[10px] text-muted">
                    {s.last_activity_at
                      ? `${s.days_since_last_activity ?? 0}d idle · ${formatDate(s.last_activity_at)}`
                      : "no recorded activity"}
                  </span>
                </div>
                {/* Feature 4 — format compliance */}
                <ComplianceBadge s={s} />
              </div>

              <div className="hidden font-mono text-sm md:block md:text-right">{s.exp_total}</div>
              <div className="hidden font-mono text-sm text-muted md:block md:text-right">
                {s.rank ?? "—"}
              </div>
            </div>
          ))}
          {visible.length === 0 && (
            <div className="px-5 py-6 text-sm text-muted">
              No students match this filter.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
