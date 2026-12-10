"use client";

import { useCallback, useEffect, useState } from "react";
import { browserFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

interface AuditEntry {
  id: number;
  actor: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  before: string | null;
  after: string | null;
  created_at: string;
}

interface AuditResponse {
  entries: AuditEntry[];
}

const ACTION_TONE: Record<string, string> = {
  login: "bg-sky-500/15 text-sky-400",
  logout: "bg-slate-500/15 text-slate-400",
  "student.mapping.update": "bg-amber-500/15 text-amber-400",
  "leader.assign": "bg-indigo-500/15 text-indigo-300",
  "user.create": "bg-violet-500/15 text-violet-300",
};

function tone(action: string): string {
  if (ACTION_TONE[action]) return ACTION_TONE[action];
  if (action.startsWith("correction.")) return "bg-emerald-500/15 text-emerald-400";
  if (action.startsWith("verification.")) return "bg-violet-500/15 text-violet-300";
  if (action.startsWith("sync")) return "bg-indigo-500/15 text-indigo-300";
  return "bg-paper-deep text-ink-soft";
}

export default function AuditPanel() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await browserFetch<AuditResponse>(
        "/api/admin/audit?limit=200",
      );
      setEntries(data.entries);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit log");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [load]);

  const visible = filter
    ? entries.filter((e) => e.action.includes(filter))
    : entries;

  const actions = Array.from(new Set(entries.map((e) => e.action))).sort();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-extrabold tracking-tight">Audit log</h2>
          <p className="text-xs text-muted">
            Every privileged action — logins, syncs, mapping changes and queue
            resolutions — is recorded immutably.
          </p>
        </div>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="w-full rounded-xl border-2 border-ink bg-card px-4 py-2 text-sm font-bold outline-none focus:border-indigo-500/50 sm:w-auto"
        >
          <option value="">All actions</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-2xl border-2 border-rose-500 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-400">
          {error}
        </div>
      )}

      <div className="sticker-card overflow-hidden bg-card">
        <div className="hidden grid-cols-[150px_180px_1fr_160px] gap-4 border-b-[3px] border-ink bg-paper-deep px-5 py-3.5 text-xs font-semibold uppercase tracking-wider text-muted md:grid">
          <div>When</div>
          <div>Actor</div>
          <div>Action</div>
          <div>Detail</div>
        </div>
        <div className="divide-y divide-rule">
          {loading ? (
            Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton mx-5 my-3 h-12" />
            ))
          ) : visible.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-muted">
              No audit entries{filter ? ` for "${filter}"` : ""}.
            </div>
          ) : (
            visible.map((e) => (
              <div
                key={e.id}
                className="grid grid-cols-1 gap-1.5 px-5 py-3.5 text-sm md:grid-cols-[150px_180px_1fr_160px] md:gap-4"
              >
                <div className="font-mono text-xs text-muted">
                  {formatDateTime(e.created_at)}
                </div>
                <div className="truncate text-xs text-muted">
                  {e.actor ?? "system"}
                </div>
                <div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${tone(
                      e.action,
                    )}`}
                  >
                    {e.action}
                  </span>
                  {e.entity && (
                    <span className="ml-2 font-mono text-[11px] text-muted">
                      {e.entity}
                      {e.entity_id ? `#${e.entity_id}` : ""}
                    </span>
                  )}
                </div>
                <div className="truncate text-xs text-muted" title={e.after ?? e.before ?? ""}>
                  {e.after ?? e.before ?? "—"}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <p className="text-center text-xs text-muted">
        Showing {visible.length} of {entries.length} entries (latest 200 loaded)
      </p>
    </div>
  );
}
