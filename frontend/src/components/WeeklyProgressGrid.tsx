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

const STATUS_META: Record<
  Status,
  { label: string; dot: string; text: string; badge: string }
> = {
  "all-done": {
    label: "All done",
    dot: "bg-emerald-500",
    text: "text-emerald-300",
    badge: "bg-mint-tint",
  },
  "in-progress": {
    label: "In progress",
    dot: "bg-ink",
    text: "text-ink",
    badge: "bg-butter",
  },
  "not-started": {
    label: "Not started",
    dot: "bg-slate-400",
    text: "text-ink-soft",
    badge: "bg-paper-deep",
  },
};

/** One task row inside the expanded week detail. */
function TaskRow({ task, tone }: { task: WeekTask; tone: "pending" | "done" }) {
  const done = tone === "done";
  return (
    <li
      className={`flex items-start gap-3 rounded-xl border-2 border-ink/15 px-3 py-2.5 ${
        done ? "bg-mint-tint" : "bg-butter-tint"
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 border-ink text-[11px] font-extrabold text-ink ${
          done ? "bg-mint" : "bg-butter"
        }`}
      >
        {done ? "✓" : "!"}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <code className="rounded border border-ink/20 bg-card px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
            {task.task_id}
          </code>
          {task.is_milestone && (
            <span className="rounded-full border border-ink/20 bg-grape-tint px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-ink">
              milestone
            </span>
          )}
          {/* Feature 2 — punctuality badges (only when the week has a deadline). */}
          {done && task.timeliness === "on_time" && (
            <span className="rounded-full border border-ink/20 bg-card px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-emerald-300">
              on-time
            </span>
          )}
          {done && task.timeliness === "late" && (
            <span className="rounded-full border border-ink/20 bg-card px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-orange-300">
              late
            </span>
          )}
        </div>
        <p className="mt-1 text-sm leading-snug text-ink-soft">{task.name}</p>
        {done && task.completed_at && (
          <p className="mt-0.5 font-mono text-[10px] text-ink-soft">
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
    <section className="sticker-card mt-8 bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">
            Weekly task status
          </h2>
          <StreakBadge streak={streak} size="sm" />
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border-2 border-ink bg-paper-deep px-3 py-1 font-mono text-[11px] font-bold text-ink-soft">
          <span className="text-emerald-300">{totalCompleted}</span> done ·{" "}
          <span className="text-amber-300">{totalPending}</span> pending
        </span>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
              className={`sticker-card sticker-lift group p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tomato/60 ${
                isOpen ? "bg-butter-tint" : "bg-card hover:bg-butter-tint/40"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-display text-base font-extrabold text-ink">
                  Week {w.week_number}
                </span>
                <span className="font-mono text-xs font-bold text-ink-soft">
                  {w.completed}/{w.total}
                </span>
              </div>
              <div className="mt-0.5 truncate text-xs text-ink-soft" title={w.title}>
                {w.title}
              </div>
              {/* Feature 2 — deadline line renders only when one is set. */}
              {w.due_date && (
                <div className="mt-1.5 inline-flex max-w-full items-center gap-1 truncate rounded-full border border-ink/20 bg-paper px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.06em] text-orange-300">
                  ⏱ due {formatDateTime(w.due_date)}
                </div>
              )}

              <div className="mt-3 flex items-center justify-between text-xs font-semibold">
                <span className="text-emerald-300">{w.completed} done</span>
                <span className={w.pending > 0 ? "text-amber-300" : "text-ink-soft"}>
                  {w.pending} pending
                </span>
              </div>
              <div className="mt-2">
                <ProgressBar percent={w.percent} height="h-1.5" />
              </div>

              <div className="mt-3 flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border border-ink/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] ${meta.badge} ${meta.text}`}
                >
                  <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                  {meta.label}
                </span>
                <span className="font-mono text-[10px] font-semibold text-ink-soft transition group-hover:text-ink">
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
            className="overflow-hidden px-1.5 pb-2"
          >
            <div className="mt-5 rounded-[22px] border-[3px] border-ink bg-paper-deep/65 p-4 shadow-[4px_4px_0_#1a1714] sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-base font-extrabold tracking-tight text-ink">
                    Week {selected.week_number} — {selected.title}
                  </h3>
                  <span className="rounded-full border-2 border-ink bg-card px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink">
                    {selected.completed}/{selected.total} done · {selected.pending} pending
                  </span>
                  {/* Feature 2 — deadline + punctuality summary (hidden when
                      the week has no due_date: no deadline, no verdict). */}
                  {selected.due_date && (
                    <span className="rounded-full border border-ink/20 bg-butter-tint px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink">
                      ⏱ due {formatDateTime(selected.due_date)}
                    </span>
                  )}
                  {selected.due_date && (
                    <span className="rounded-full border border-ink/20 bg-mint-tint px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                      {selected.on_time} on-time
                    </span>
                  )}
                  {selected.due_date && selected.late > 0 && (
                    <span className="rounded-full border border-ink/20 bg-tomato-tint px-2.5 py-0.5 font-mono text-[11px] font-bold text-orange-300">
                      {selected.late} late
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setOpenWeek(null)}
                  aria-label="Close week detail"
                  className="sticker-btn bg-card px-3 py-1.5 text-xs font-bold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tomato/60"
                >
                  Close ✕
                </button>
              </div>

              {/* Pending FIRST — what the student still needs to finish */}
              <div className="mt-5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.1em] text-amber-300">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-500" />
                  Pending tasks ({selected.pending})
                </div>
                {selected.pending === 0 ? (
                  <p className="mt-2 rounded-xl border-2 border-ink/15 bg-mint-tint px-3 py-2.5 text-sm font-medium text-ink">
                    🎉 Nothing pending — every task in this week is complete.
                  </p>
                ) : (
                  <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.1em] text-emerald-300">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-500" />
                  Completed tasks ({selected.completed})
                </div>
                {selected.completed === 0 ? (
                  <p className="mt-2 rounded-xl border-2 border-dashed border-ink/25 bg-card px-3 py-2.5 text-sm text-ink-soft">
                    No verified completions yet for this week — tasks are credited
                    when a merged pull request declares them.
                  </p>
                ) : (
                  <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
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
