"use client";

import { useCallback, useEffect, useState } from "react";
import {
  browserFetch,
  type ChangedFile,
  type CommitEvidence,
  type VerificationItem,
} from "@/lib/api";
import { formatDateTime } from "@/lib/format";

const KIND_LABEL: Record<string, string> = {
  no_task_declared: "No task declared",
  unknown_contributor: "Unknown contributor",
  invalid_task_id: "Invalid task ID",
  conflicting_task: "Conflicting task",
  pr_sanity: "PR sanity",
};

/** Anti-farming flags (Feature 1) — short warning labels for invigilators. */
const FLAG_LABEL: Record<string, string> = {
  outside_student_folder: "Outside Folder",
  trivial_diff: "Trivial Diff",
  duplicate_task_or_burst: "Duplicate/Burst",
};

/**
 * Feature 5 — one-click reasons for a rejection. They only pre-fill the
 * required text field; the invigilator can edit it freely before confirming.
 */
const REJECT_CHIPS = [
  "Wrong student folder",
  "Task not actually completed",
  "Duplicate/spam PR",
] as const;

const REPO_URL = "https://github.com/StartwithDot/DATA_ENGINEERING_SPRINT-1";

/**
 * "+14 −3 · 2 files — students/DE1/x.md, README.md".
 * Pure string math over API data: identical on server and client, so it can
 * never cause a hydration mismatch (see src/lib/format.ts for the same rule).
 */
function fileSummary(files: ChangedFile[]): string {
  const additions = files.reduce((n, f) => n + f.additions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);
  const shown = files.slice(0, 2).map((f) => f.path).join(", ");
  const more = files.length > 2 ? ` +${files.length - 2} more` : "";
  const plural = files.length === 1 ? "" : "s";
  return `+${additions} −${deletions} · ${files.length} file${plural} — ${shown}${more}`;
}

function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

interface AdminTask {
  id: number;
  task_id: string;
  name: string;
  week: number;
}

/* --------------------------------------------------- evidence drawer (F5) */

/**
 * "Inspect Evidence" — every field below arrives inline with
 * `GET /api/admin/verification`, so opening the drawer costs no extra
 * GitHub API call (the unauthenticated budget is 60 req/hr).
 */
function EvidenceDrawer({
  item,
  onClose,
}: {
  item: VerificationItem;
  onClose: () => void;
}) {
  // Escape closes; captured as an effect so the handler never goes stale.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const prUrl =
    item.pr_html_url ??
    (item.pr_number !== null ? `${REPO_URL}/pull/${item.pr_number}` : null);
  const additions = item.changed_files.reduce((n, f) => n + f.additions, 0);
  const deletions = item.changed_files.reduce((n, f) => n + f.deletions, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Evidence for ${item.pr_number !== null ? `PR #${item.pr_number}` : "this claim"}`}
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close evidence"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />

      {/* Panel */}
      <div className="relative flex h-full w-full max-w-2xl flex-col border-l border-edge bg-background shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-edge px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Inspect evidence
            </p>
            <h3 className="mt-1 truncate text-sm font-semibold">
              {item.pr_number !== null ? `PR #${item.pr_number}` : KIND_LABEL[item.kind] ?? item.kind}
              {item.pr_title ? ` — ${item.pr_title}` : ""}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg border border-edge px-3 py-1.5 text-xs text-muted transition hover:border-rose-500/40 hover:text-rose-300"
          >
            Close
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 text-sm">
          {/* -- PR identity ------------------------------------------------ */}
          <section className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {prUrl && (
                <a
                  href={prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-indigo-600/80 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                >
                  Open on GitHub ↗
                </a>
              )}
              {item.author_login && (
                <span className="text-xs text-muted">
                  by <span className="font-mono text-foreground">@{item.author_login}</span>
                </span>
              )}
            </div>

            <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Merged</dt>
                <dd className="text-right">
                  {item.merged && item.merged_at
                    ? formatDateTime(item.merged_at)
                    : item.merged
                      ? "yes (time not recorded)"
                      : "not merged"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Merged by</dt>
                <dd className="text-right font-mono">
                  {/* Only GitHub's detail endpoint carries merged_by; rows
                      synced before Feature 5 honestly report "not recorded". */}
                  {item.merged_by ? `@${item.merged_by}` : "not recorded"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Queued</dt>
                <dd className="text-right">{formatDateTime(item.created_at)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Kind</dt>
                <dd className="text-right">{KIND_LABEL[item.kind] ?? item.kind}</dd>
              </div>
            </dl>
          </section>

          {/* -- why it is queued ------------------------------------------- */}
          <section>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
              Why it is queued
            </h4>
            <p className="leading-relaxed text-muted">{item.detail}</p>
          </section>

          {/* -- Feature 1 sanity flags -------------------------------------- */}
          <section>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
              Sanity flags
            </h4>
            {item.flags.length === 0 ? (
              <p className="text-xs text-muted">
                {item.changed_files.length === 0
                  ? "Never evaluated (historical PR) or nothing suspicious found."
                  : "Evaluated — nothing suspicious found."}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {item.flags.map((flag) => (
                  <span
                    key={flag}
                    title={`Folder-ownership & PR sanity check: ${flag}`}
                    className="rounded-md border border-rose-500/50 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-300"
                  >
                    {FLAG_LABEL[flag] ?? flag}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* -- changed files ---------------------------------------------- */}
          <section>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
              Changed files
            </h4>
            {item.changed_files.length === 0 ? (
              <p className="text-xs text-muted">No file summary recorded for this PR.</p>
            ) : (
              <>
                <p className="mb-2 text-xs text-muted">
                  {item.changed_files.length} file
                  {item.changed_files.length === 1 ? "" : "s"} ·{" "}
                  <span className="text-emerald-400">+{additions}</span>{" "}
                  <span className="text-rose-400">−{deletions}</span>
                </p>
                <ul className="divide-y divide-edge/60 rounded-xl border border-edge">
                  {item.changed_files.map((f) => (
                    <li
                      key={f.path}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <span className="truncate font-mono text-xs" title={f.path}>
                        {f.path}
                      </span>
                      <span className="shrink-0 font-mono text-[11px]">
                        <span className="text-emerald-400">+{f.additions}</span>{" "}
                        <span className="text-rose-400">−{f.deletions}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {/* -- PR description ---------------------------------------------- */}
          <section>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
              PR description
            </h4>
            {item.pr_body ? (
              <pre className="whitespace-pre-wrap rounded-xl border border-edge bg-surface/60 px-3.5 py-3 font-sans text-xs leading-relaxed text-muted">
                {item.pr_body}
              </pre>
            ) : (
              <p className="text-xs text-muted">No description provided.</p>
            )}
          </section>

          {/* -- commits ------------------------------------------------------ */}
          <section>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
              Commits ({item.commits.length})
            </h4>
            {item.commits.length === 0 ? (
              <p className="text-xs text-muted">No commit rows recorded for this PR.</p>
            ) : (
              <ul className="divide-y divide-edge/60 rounded-xl border border-edge">
                {item.commits.map((c: CommitEvidence) => (
                  <li key={c.sha} className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <a
                        href={
                          prUrl
                            ? `${prUrl}/commits/${c.sha}`
                            : `https://github.com/StartwithDot/DATA_ENGINEERING_SPRINT-1/commit/${c.sha}`
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[11px] text-indigo-400 hover:text-indigo-300"
                        title={c.sha}
                      >
                        {shortSha(c.sha)} ↗
                      </a>
                      <span className="text-[11px] text-muted">
                        {c.author_login ? `@${c.author_login}` : "unknown author"}
                        {c.authored_at ? ` · ${formatDateTime(c.authored_at)}` : ""}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted">
                      {c.message ?? "(no message)"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- panel (F5) */

export default function VerificationPanel() {
  const [items, setItems] = useState<VerificationItem[]>([]);
  const [tasks, setTasks] = useState<AdminTask[]>([]);
  const [taskPick, setTaskPick] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState<number | null>(null);
  const [reason, setReason] = useState("");

  // Feature 5 — evidence drawer + explicit rejection.
  const [inspecting, setInspecting] = useState<VerificationItem | null>(null);
  const [rejecting, setRejecting] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    try {
      const data = await browserFetch<VerificationItem[]>(
        "/api/admin/verification?status=pending",
      );
      setItems(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load queue");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    browserFetch<{ tasks: AdminTask[] }>("/api/admin/tasks")
      .then((d) => setTasks(d.tasks))
      .catch(() => setTasks([]));
  }, [load]);

  async function resolve(id: number, action: "dismiss" | "add_task", taskId?: number) {
    if (action === "add_task" && !taskId) {
      setError("Pick the curriculum task to credit before approving.");
      return;
    }
    setResolving(id);
    setError(null);
    try {
      await browserFetch(`/api/admin/verification/${id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          task_id: taskId ?? null,
          reason: reason || (action === "dismiss" ? "Dismissed by reviewer" : "Manual credit"),
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Resolution failed");
    } finally {
      setResolving(null);
    }
  }

  /**
   * Feature 5 — an explicit rejection. The reason is REQUIRED: the backend
   * answers 400 for a blank one, and the audit log records it together with
   * the PR/student context. A rejection never credits a task.
   */
  async function rejectClaim(item: VerificationItem) {
    const text = (rejectReason[item.id] ?? "").trim();
    if (!text) {
      setError("A rejection reason is required — pick a chip or type one.");
      return;
    }
    setResolving(item.id);
    setError(null);
    try {
      await browserFetch(`/api/admin/verification/${item.id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", reason: text }),
      });
      setRejecting((cur) => (cur === item.id ? null : cur));
      setRejectReason((p) => {
        const next = { ...p };
        delete next[item.id];
        return next;
      });
      setInspecting(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rejection failed");
    } finally {
      setResolving(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-edge bg-surface/50 px-4 py-3 text-sm text-muted">
        Ambiguous contributions are parked here. <strong className="text-foreground">Nothing
        is ever awarded automatically</strong> — resolve each item explicitly. Sanity flags
        (Outside Folder · Trivial Diff · Duplicate/Burst) are advisory: they never change
        EXP or task credit by themselves.
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      <div className="mb-4">
        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">
          Reason (recorded in the audit log)
        </label>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Confirmed with student in Discord"
          className="w-full max-w-xl rounded-xl border border-edge bg-surface-2/70 px-4 py-2.5 text-sm outline-none focus:border-indigo-500/60"
        />
      </div>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton h-24 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-edge bg-surface/50 px-6 py-14 text-center">
          <div className="text-3xl">✓</div>
          <p className="mt-3 text-sm font-semibold">Verification queue is clear</p>
          <p className="mt-1 text-xs text-muted">
            Every merged pull request has been resolved.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-2xl border border-edge bg-surface/50 p-5 transition hover:border-amber-500/30"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                      {KIND_LABEL[item.kind] ?? item.kind}
                    </span>
                    {item.pr_number !== null && (
                      <a
                        href={`${REPO_URL}/pull/${item.pr_number}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs text-indigo-400 hover:text-indigo-300"
                      >
                        PR #{item.pr_number} ↗
                      </a>
                    )}
                    {item.author_login && (
                      <span className="text-xs text-muted">@{item.author_login}</span>
                    )}
                    {item.flags.map((flag) => (
                      <span
                        key={flag}
                        title={`Folder-ownership & PR sanity check: ${flag}`}
                        className="rounded-md border border-rose-500/50 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-300"
                      >
                        {FLAG_LABEL[flag] ?? flag}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{item.detail}</p>
                  {item.changed_files.length > 0 && (
                    <p
                      className="mt-1.5 truncate font-mono text-[11px] text-amber-200/70"
                      title={item.changed_files.map((f) => f.path).join("\n")}
                    >
                      {fileSummary(item.changed_files)}
                    </p>
                  )}
                  {item.pr_title && (
                    <p className="mt-1.5 truncate text-xs text-muted/70" title={item.pr_title}>
                      “{item.pr_title}”
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-col items-end gap-2">
                  <select
                    value={taskPick[item.id] ?? ""}
                    onChange={(e) =>
                      setTaskPick((p) => ({
                        ...p,
                        [item.id]: Number(e.target.value),
                      }))
                    }
                    className="w-full max-w-[240px] rounded-lg border border-edge bg-surface-2/70 px-3 py-2 text-xs outline-none focus:border-indigo-500/60 md:w-auto"
                  >
                    <option value="">Credit to task…</option>
                    {tasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        W{t.week} · {t.task_id} — {t.name}
                      </option>
                    ))}
                  </select>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      onClick={() => setInspecting(item)}
                      disabled={resolving === item.id}
                      className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2 text-xs font-medium text-indigo-300 transition hover:border-indigo-400 hover:text-indigo-200 disabled:opacity-50"
                    >
                      Inspect Evidence
                    </button>
                    <button
                      onClick={() =>
                        setRejecting((cur) => (cur === item.id ? null : item.id))
                      }
                      disabled={resolving === item.id}
                      aria-expanded={rejecting === item.id}
                      className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-300 transition hover:border-rose-400 hover:text-rose-200 disabled:opacity-50"
                    >
                      {rejecting === item.id ? "Cancel" : "Reject Claim"}
                    </button>
                    <button
                      onClick={() => resolve(item.id, "dismiss")}
                      disabled={resolving === item.id}
                      className="rounded-lg border border-edge px-3.5 py-2 text-xs font-medium text-muted transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                    >
                      Dismiss
                    </button>
                    <button
                      onClick={() => resolve(item.id, "add_task", taskPick[item.id])}
                      disabled={resolving === item.id || !taskPick[item.id]}
                      className="rounded-lg bg-emerald-600/80 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {resolving === item.id ? "Working…" : "Credit task"}
                    </button>
                  </div>
                </div>
              </div>

              {/* -- Feature 5: explicit rejection form ---------------------- */}
              {rejecting === item.id && (
                <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/5 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                    Reject this claim
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    No task is credited. The reason is required and is written to the
                    audit log together with the PR and student context.
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {REJECT_CHIPS.map((chip) => {
                      const active = (rejectReason[item.id] ?? "").trim() === chip;
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() =>
                            setRejectReason((p) => ({ ...p, [item.id]: chip }))
                          }
                          className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                            active
                              ? "border-rose-400 bg-rose-500/20 text-rose-200"
                              : "border-edge bg-surface-2/70 text-muted hover:border-rose-500/40 hover:text-rose-300"
                          }`}
                        >
                          {chip}
                        </button>
                      );
                    })}
                  </div>

                  <textarea
                    value={rejectReason[item.id] ?? ""}
                    onChange={(e) =>
                      setRejectReason((p) => ({ ...p, [item.id]: e.target.value }))
                    }
                    rows={2}
                    required
                    placeholder="Required — why is this claim invalid?"
                    className="mt-3 w-full rounded-xl border border-edge bg-surface-2/70 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500/60"
                  />

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-muted">
                      {(rejectReason[item.id] ?? "").trim().length === 0
                        ? "A reason is required to reject."
                        : "Ready to reject — 0 tasks will be granted."}
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setRejecting(null)}
                        disabled={resolving === item.id}
                        className="rounded-lg border border-edge px-3.5 py-2 text-xs font-medium text-muted transition hover:text-foreground disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => rejectClaim(item)}
                        disabled={
                          resolving === item.id ||
                          (rejectReason[item.id] ?? "").trim().length === 0
                        }
                        className="rounded-lg bg-rose-600/80 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                      >
                        {resolving === item.id ? "Rejecting…" : "Confirm rejection"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* -- Feature 5: evidence drawer ------------------------------------ */}
      {inspecting && (
        <EvidenceDrawer item={inspecting} onClose={() => setInspecting(null)} />
      )}
    </div>
  );
}
