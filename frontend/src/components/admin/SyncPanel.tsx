"use client";

import { useCallback, useEffect, useState } from "react";
import { browserFetch, type SyncRunResponse, type SyncStatusResponse } from "@/lib/api";
import { formatDateTime, formatTime } from "@/lib/format";

const STATUS_TONE: Record<string, string> = {
  success: "bg-emerald-500/15 text-emerald-400",
  partial: "bg-amber-500/15 text-amber-400",
  failed: "bg-rose-500/15 text-rose-400",
  running: "bg-sky-500/15 text-sky-400",
};

export default function SyncPanel() {
  const [status, setStatus] = useState<SyncStatusResponse | null>(null);
  const [lastRun, setLastRun] = useState<SyncRunResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await browserFetch<SyncStatusResponse>("/api/admin/sync/status");
      setStatus(s);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sync status");
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, [load]);

  async function syncNow() {
    setBusy(true);
    setError(null);
    try {
      const run = await browserFetch<SyncRunResponse>("/api/admin/sync", {
        method: "POST",
      });
      setLastRun(run);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {/* status cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-edge bg-surface/50 p-5">
          <div className="text-xs uppercase tracking-wider text-muted">State</div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                status?.running ? "bg-sky-400 animate-pulse" : "bg-emerald-400"
              }`}
            />
            <span className="font-semibold">
              {status?.running ? "Syncing…" : "Idle"}
            </span>
          </div>
        </div>
        <div className="rounded-2xl border border-edge bg-surface/50 p-5">
          <div className="text-xs uppercase tracking-wider text-muted">Last success</div>
          <div className="mt-2 text-sm font-semibold">
            {status?.last_success_at
              ? formatDateTime(status.last_success_at)
              : "Never (backfill in progress)"}
          </div>
        </div>
        <div className="rounded-2xl border border-edge bg-surface/50 p-5">
          <div className="text-xs uppercase tracking-wider text-muted">Next scheduled</div>
          <div className="mt-2 text-sm font-semibold">
            {status?.next_run_at ? formatDateTime(status.next_run_at) : "—"}
          </div>
          <div className="mt-1 text-xs text-muted">
            every {status?.interval_minutes ?? 15} minutes
          </div>
        </div>
        <div className="rounded-2xl border border-edge bg-surface/50 p-5">
          <div className="text-xs uppercase tracking-wider text-muted">Backfill</div>
          <div className="mt-2 text-sm font-semibold">
            {status?.backfill_complete ? "Complete ✓" : "In progress"}
          </div>
        </div>
      </div>

      {/* sync now */}
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-edge bg-surface/50 p-5">
        <button
          onClick={syncNow}
          disabled={busy || status?.running}
          className="rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(99,102,241,0.3)] transition hover:shadow-[0_8px_30px_rgba(99,102,241,0.5)] disabled:opacity-60"
        >
          {busy ? "Syncing with GitHub…" : "⚡ Sync now"}
        </button>
        <p className="text-xs text-muted">
          Runs the same pipeline as the scheduler under the same lock — two syncs
          can never run at once.
        </p>
      </div>

      {/* last manual run result */}
      {lastRun && (
        <div className="rounded-2xl border border-edge bg-surface/50 p-5">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">
              Last run result
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                STATUS_TONE[lastRun.status] ?? "bg-surface-2 text-muted"
              }`}
            >
              {lastRun.status}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {[
              ["PRs scanned", lastRun.prs_scanned],
              ["New PRs", lastRun.new_prs],
              ["Merged processed", lastRun.merged_prs_processed],
              ["Tasks added", lastRun.task_records_added],
              ["EXP created", lastRun.exp_transactions_created],
              ["API calls", lastRun.api_calls],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl bg-surface-2/60 px-3 py-2.5">
                <div className="font-mono text-lg font-bold">{value}</div>
                <div className="text-[10px] uppercase tracking-wider text-muted">
                  {label}
                </div>
              </div>
            ))}
          </div>
          {(lastRun.unknown_contributors > 0 || lastRun.invalid_task_mappings > 0) && (
            <p className="mt-3 text-xs text-amber-400">
              {lastRun.unknown_contributors} unknown contributor(s) and{" "}
              {lastRun.invalid_task_mappings} invalid task ID(s) were queued for review —
              nothing was awarded automatically.
            </p>
          )}
          {lastRun.errors.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs text-rose-400">
              {lastRun.errors.map((e) => (
                <li key={e}>• {e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* recent runs */}
      <div className="overflow-hidden rounded-2xl border border-edge bg-surface/50">
        <div className="border-b border-edge bg-surface-2/50 px-5 py-3.5 text-sm font-semibold">
          Recent runs
        </div>
        <div className="divide-y divide-edge/70">
          {(status?.recent_runs ?? []).map((run) => (
            <div key={run.id} className="grid grid-cols-2 gap-3 px-5 py-3.5 text-sm sm:grid-cols-6">
              <div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    STATUS_TONE[run.status] ?? "bg-surface-2 text-muted"
                  }`}
                >
                  {run.status}
                </span>
              </div>
              <div className="text-muted">{run.trigger}</div>
              <div className="text-muted sm:text-right">
                {formatTime(run.started_at)}
              </div>
              <div className="font-mono text-muted sm:text-right">+{run.new_prs} PRs</div>
              <div className="font-mono text-muted sm:text-right">
                +{run.exp_transactions_created} EXP
              </div>
              <div className="font-mono text-muted sm:text-right">
                {run.api_calls} calls
              </div>
            </div>
          ))}
          {(status?.recent_runs ?? []).length === 0 && (
            <div className="px-5 py-8 text-center text-sm text-muted">
              No synchronization runs recorded yet.
            </div>
          )}
        </div>
      </div>

      {status?.last_error && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
          Last error: {status.last_error}
        </div>
      )}
    </div>
  );
}
