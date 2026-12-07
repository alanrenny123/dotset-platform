"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { useState } from "react";
import ProgressBar from "./ProgressBar";
import RankBadge from "./RankBadge";
import StreakBadge from "./StreakBadge";
import type { LeaderboardResponse, LeaderboardRow } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

type Scope = "overall" | "week";

export default function LeaderboardTable({
  initial,
}: {
  initial: LeaderboardResponse;
}) {
  const [scope, setScope] = useState<Scope>(initial.scope);
  const [week, setWeek] = useState<number | null>(initial.week);
  const [data, setData] = useState<LeaderboardResponse>(initial);
  const [loading, setLoading] = useState(false);

  async function load(nextScope: Scope, nextWeek: number | null) {
    setLoading(true);
    try {
      const q = new URLSearchParams({ scope: nextScope });
      if (nextScope === "week" && nextWeek) q.set("week", String(nextWeek));
      const res = await fetch(`/api/leaderboard?${q.toString()}`);
      const json: LeaderboardResponse = await res.json();
      setData(json);
      setScope(nextScope);
      setWeek(json.week);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      {/* controls */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex rounded-xl border border-edge bg-surface p-1">
          {(["overall", "week"] as Scope[]).map((s) => (
            <button
              key={s}
              onClick={() => load(s, s === "week" ? (week ?? data.week ?? 1) : null)}
              className={`rounded-lg px-4 py-2 text-sm font-medium capitalize transition ${
                scope === s
                  ? "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40"
                  : "text-muted hover:text-foreground"
              }`}
            >
              {s === "overall" ? "Overall" : "Weekly"}
            </button>
          ))}
        </div>

        {scope === "week" && (
          <select
            value={week ?? 1}
            onChange={(e) => load("week", Number(e.target.value))}
            className="rounded-xl border border-edge bg-surface px-4 py-2.5 text-sm text-foreground outline-none focus:border-indigo-500/50"
          >
            {Array.from({ length: 15 }, (_, i) => i + 1).map((w) => (
              <option key={w} value={w}>
                Week {w}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* tie-break disclosure */}
      <p className="mb-5 rounded-xl border border-edge bg-surface/50 px-4 py-3 text-xs leading-relaxed text-muted">
        <strong className="text-foreground">Ranking rule:</strong> {data.tie_break_rule}
      </p>

      <div className={`overflow-hidden rounded-2xl border border-edge bg-surface/50 transition ${loading ? "opacity-60" : ""}`}>
        {/* header (desktop) */}
        <div className="hidden grid-cols-[64px_1fr_110px_110px_130px] gap-4 border-b border-edge bg-surface-2/60 px-5 py-3.5 text-xs font-semibold uppercase tracking-wider text-muted md:grid">
          <div>Rank</div>
          <div>Student</div>
          <div className="text-right">Merged PRs</div>
          <div className="text-right">Tasks</div>
          <div className="text-right">EXP</div>
        </div>

        <div className="divide-y divide-edge/70">
          {data.items.map((row, i) => (
            <motion.div
              key={row.roll_no}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.35, delay: Math.min(i * 0.03, 0.5) }}
            >
              <StudentRow row={row} />
            </motion.div>
          ))}

          {data.items.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-muted">
              No students have earned EXP in this scope yet.
            </div>
          )}
        </div>
      </div>

      <p className="mt-4 text-center text-xs text-muted">
        Generated {formatDateTime(data.generated_at)} (UTC) · EXP is awarded for
        merged pull requests and for the audited pre-platform baseline · streak =
        consecutive weeks completed back from the current week
      </p>
    </div>
  );
}

function StudentRow({ row }: { row: LeaderboardRow }) {
  return (
    <Link
      href={`/students/${row.roll_no}`}
      className="grid grid-cols-[48px_1fr_auto] items-center gap-4 px-5 py-4 transition hover:bg-indigo-500/[0.07] md:grid-cols-[64px_1fr_110px_110px_130px]"
    >
      <div className="flex justify-center md:justify-start">
        <RankBadge rank={row.rank} />
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate font-semibold">{row.full_name}</span>
          {row.rank <= 3 && (
            <span className="hidden rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300 sm:inline">
              {row.rank === 1 ? "Leader" : row.rank === 2 ? "Chasing" : "Podium"}
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="font-mono">{row.roll_no}</span>
          <StreakBadge streak={row.streak} size="sm" />
          {row.github_username && (
            <>
              <span>·</span>
              <span className="truncate">@{row.github_username}</span>
            </>
          )}
        </div>
        <div className="mt-2 max-w-[220px] md:hidden">
          <ProgressBar percent={row.progress_percent} height="h-1.5" />
        </div>
      </div>

      <div className="hidden text-right font-mono text-sm text-muted md:block">
        {row.merged_pr_count}
      </div>
      <div className="hidden text-right font-mono text-sm text-muted md:block">
        {row.completed_task_count}
      </div>

      <div className="text-right">
        <div className="font-mono text-lg font-bold text-foreground">{row.exp_total}</div>
        <div className="text-[10px] uppercase tracking-wider text-muted">EXP</div>
      </div>
    </Link>
  );
}
