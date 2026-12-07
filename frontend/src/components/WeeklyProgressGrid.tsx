"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { WeekProgress, WeekTask } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import StreakBadge from "./StreakBadge";
import ProgressBar from "./ProgressBar";

type Status = "all-done" | "in-progress" | "not-started";

function statusOf(w: WeekProgress): Status {
  if (w.pending === 0) return "all-done";
  if (w.completed === 0) return "not-started";
  return "in-progress";
}

const STATUS_META: Record<Status, { label: string; dot: string; text: string }> = {
  "all-done": { label: "All done", dot: "bg-emerald-400", text: "text-emerald-400" },
  "in-progress": { label: "In progress", dot: "bg-amber-400", text: "text-amber-400" },
  "not-started": { label: "Not started", dot: "bg-slate-500", text: "text-muted" },
};

/** One task row inside the expanded week detail. */
function TaskRow({ task, tone }: { task: WeekTask; tone: "pending" | "done" }) {
  const done = tone === "done";
  return (
    <li
      className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${
        done
          ? "border-emerald-500/20 bg-emerald-500/[0.06]"
          : "border-amber-500/25 bg-amber-500/[0.07]"
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] font-bold ${
          done ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
        }`}
      >
        {done ? "✓" : "!"}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <code className="font-mono text-xs font-semibold text-foreground">
            {task.task_id}
          </code>
          {task.is_milestone && (
            <span className="rounded border border-violet-500/40 bg-violet-500/10 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-violet-300">
              milestone
            </span>
          )}
          {/* Feature 2 — punctuality badges (only when the week has a deadline). */}
          {done && task.timeliness === "on_time" && (
            <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-emerald-300">
              on-time
            </span>
          )}
          {done && task.timeliness === "late" && (
            <span className="rounded border border-orange-500/50 bg-orange-500/15 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-orange-300">
              late
            </span>
          )}
        </div>
        <p className="mt-0.5 text-sm leading-snug text-muted">{task.name}</p>
        {done && task.completed_at && (
          <p className="mt-0.5 font-mono text-[10px] text-muted">
            {task.timeliness === "late" ? "Completed late" : "Completed"}{" "}
            {formatDateTime(task.completed_at)}
          </p>
        )}
      </div>
    </li>
  );
}

/**
 * Interactive "Weekly task status" grid (client leaf).
 *
 * 15 week cards → click to expand a detail panel listing that week's tasks
 * split into Pending (amber, shown first) and Completed (emerald ✓), each with
 * task_id, full name and a milestone badge. Server data comes in as props, so
 * the page around it stays a Server Component.
 */
export default function WeeklyProgressGrid({
  weeks,
  totalCompleted,
  totalPending,
  streak = 0,
}: {
  weeks: WeekProgress[];
  totalCompleted: number;
  totalPending: number;
  /** Guild streak from the API; defaults to 0 for older responses. */
  streak?: number;
}) {
  const [openWeek, setOpenWeek] = useState<number | null>(null);
  const found = weeks.find((w) => w.week_number === openWeek) ?? null;
  // tolerate API responses from before WeekProgress.tasks existed
  const selected = found ? { ...found, tasks: found.tasks ?? [] } : null;
  const detailRef = useRef<HTMLDivElement>(null);

  // Bring the opened panel into view (it sits below the grid).
  useEffect(() => {
    if (openWeek !== null) {
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [openWeek]);

  const toggle = (n: number) => setOpenWeek((cur) => (cur === n ? null : n));

  return (
    <section className="mt-8 rounded-2xl border border-edge bg-surface/50 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">
            Weekly task status
          </h2>
          <StreakBadge streak={streak} size="sm" />
        </div>
        <span className="text-xs text-muted">
          <span className="font-mono text-emerald-400">{totalCompleted}</span> done ·{" "}
          <span className="font-mono text-amber-400">{totalPending}</span> pending overall
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {weeks.map((w) => {
          const status = statusOf(w);
          const meta = STATUS_META[status];
          const isOpen = openWeek === w.week_number;
          return (
            <button
              key={w.week_number}
              type="button"
              onClick={() => toggle(w.week_number)}
              aria-expanded={isOpen}
              aria-controls="week-detail-panel"
              className={`group rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 ${
                isOpen
                  ? "border-indigo-500/60 bg-indigo-500/10 ring-1 ring-indigo-500/40"
                  : "border-edge bg-surface/60 hover:border-indigo-500/40 hover:bg-surface"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">
                  Week {w.week_number}
                </span>
                <span className="font-mono text-xs text-muted">
                  {w.completed}/{w.total}
                </span>
              </div>
              <div className="mt-0.5 truncate text-xs text-muted" title={w.title}>
                {w.title}
              </div>
              {/* Feature 2 — deadline line renders only when one is set. */}
              {w.due_date && (
                <div className="mt-1 truncate text-[10px] uppercase tracking-wider text-orange-300/90">
                  ⏱ due {formatDateTime(w.due_date)}
                </div>
              )}

              <div className="mt-3 flex items-center justify-between text-xs">
                <span className="text-emerald-400">{w.completed} done</span>
                <span className={w.pending > 0 ? "text-amber-400" : "text-muted"}>
                  {w.pending} pending
                </span>
              </div>
              <div className="mt-2">
                <ProgressBar percent={w.percent} height="h-1.5" />
              </div>

              <div className="mt-2.5 flex items-center justify-between">
                <span className={`flex items-center gap-1.5 text-[10px] uppercase tracking-widest ${meta.text}`}>
                  <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                  {meta.label}
                </span>
                <span className="text-[10px] text-muted transition group-hover:text-foreground">
                  {isOpen ? "Hide ✕" : "Tasks ▾"}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <AnimatePresence initial={false}>
        {selected && (
          <motion.div
            key={selected.week_number}
            ref={detailRef}
            id="week-detail-panel"
            role="region"
            aria-label={`Week ${selected.week_number} task detail`}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="mt-5 rounded-xl border border-indigo-500/30 bg-surface/70 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="text-sm font-semibold text-foreground">
                    Week {selected.week_number} — {selected.title}
                  </h3>
                  <span className="rounded-full border border-edge px-2.5 py-0.5 font-mono text-[11px] text-muted">
                    {selected.completed}/{selected.total} done · {selected.pending} pending
                  </span>
                  {/* Feature 2 — deadline + punctuality summary (hidden when
                      the week has no due_date: no deadline, no verdict). */}
                  {selected.due_date && (
                    <span className="rounded-full border border-orange-500/40 bg-orange-500/10 px-2.5 py-0.5 font-mono text-[11px] text-orange-300">
                      due {formatDateTime(selected.due_date)}
                    </span>
                  )}
                  {selected.due_date && (
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                      {selected.on_time} on-time
                    </span>
                  )}
                  {selected.due_date && selected.late > 0 && (
                    <span className="rounded-full border border-orange-500/50 bg-orange-500/15 px-2.5 py-0.5 font-mono text-[11px] text-orange-300">
                      {selected.late} late
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setOpenWeek(null)}
                  aria-label="Close week detail"
                  className="rounded-lg border border-edge px-2.5 py-1 text-xs text-muted transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60"
                >
                  Close ✕
                </button>
              </div>

              {/* Pending FIRST — what the student still needs to finish */}
              <div className="mt-5">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-amber-400">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-400" />
                  Pending tasks ({selected.pending})
                </div>
                {selected.pending === 0 ? (
                  <p className="mt-2 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2.5 text-sm text-emerald-300">
                    🎉 Nothing pending — every task in this week is complete.
                  </p>
                ) : (
                  <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                    {selected.tasks
                      .filter((t) => !t.completed)
                      .map((t) => (
                        <TaskRow key={t.task_id} task={t} tone="pending" />
                      ))}
                  </ul>
                )}
              </div>

              {/* Completed */}
              <div className="mt-5">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-emerald-400">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" />
                  Completed tasks ({selected.completed})
                </div>
                {selected.completed === 0 ? (
                  <p className="mt-2 rounded-lg border border-edge bg-surface/60 px-3 py-2.5 text-sm text-muted">
                    No verified completions yet for this week — tasks are credited
                    when a merged pull request declares them.
                  </p>
                ) : (
                  <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                    {selected.tasks
                      .filter((t) => t.completed)
                      .map((t) => (
                        <TaskRow key={t.task_id} task={t} tone="done" />
                      ))}
                  </ul>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
