"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { useMemo, useState } from "react";
import ProgressBar from "./ProgressBar";
import RankBadge from "./RankBadge";
import StreakBadge from "./StreakBadge";
import type { LeaderboardResponse, LeaderboardRow } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

type Scope = "overall" | "week";

const WEEKS = Array.from({ length: 15 }, (_, i) => i + 1);

export default function LeaderboardTable({
  initial,
}: {
  initial: LeaderboardResponse;
}) {
  const [scope, setScope] = useState<Scope>(initial.scope);
  const [week, setWeek] = useState<number | null>(initial.week);
  const [data, setData] = useState<LeaderboardResponse>(initial);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");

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

  const top3 = data.items.slice(0, 3);

  const query = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!query) return data.items;
    return data.items.filter(
      (row) =>
        row.full_name.toLowerCase().includes(query) ||
        row.roll_no.toLowerCase().includes(query),
    );
  }, [data.items, query]);

  return (
    <div>
      {/* controls */}
      <div className="mb-7 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto" role="group" aria-label="Leaderboard scope">
          {(["overall", "week"] as Scope[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => load(s, s === "week" ? (week ?? data.week ?? 1) : null)}
              aria-pressed={scope === s}
              className={`sticker-btn flex-1 px-5 py-2.5 text-sm font-bold capitalize sm:flex-none ${
                scope === s ? "bg-tomato text-ink" : "bg-card text-ink-soft hover:text-ink"
              }`}
            >
              {s === "overall" ? "Overall" : "Weekly"}
            </button>
          ))}
        </div>

        {scope === "week" && (
          <div
            className="flex w-full min-w-0 max-w-full items-center gap-1.5 overflow-x-auto pb-1 sm:w-auto"
            role="group"
            aria-label="Week selector"
          >
            <span className="eyebrow shrink-0 pr-1 text-[10px]">Week</span>
            {WEEKS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => load("week", w)}
                aria-pressed={week === w}
                aria-label={`Week ${w}`}
                className={`sticker-btn h-8 w-8 shrink-0 font-mono text-xs font-bold ${
                  week === w
                    ? "bg-butter text-ink"
                    : "bg-card text-ink-soft hover:text-ink"
                }`}
              >
                {w}
              </button>
            ))}
          </div>
        )}

        <label className="relative ml-auto flex w-full items-center sm:w-auto">
          <span aria-hidden className="sr-only">
            Search students
          </span>
          <span
            aria-hidden
            className="pointer-events-none absolute left-3.5 text-sm text-ink-soft"
          >
            ⌕
          </span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or roll…"
            className="w-full rounded-full border-[3px] border-ink bg-card py-2.5 pl-9 pr-4 text-sm font-medium text-ink shadow-[3px_3px_0_#1a1714] outline-none transition placeholder:text-ink-soft/70 focus:ring-2 focus:ring-tomato/40 sm:w-64"
          />
        </label>
      </div>

      {/* top-3 spotlight */}
      {top3.length > 0 && (
        <div className="mb-9">
          <p className="eyebrow mb-3">
            Top 3 · {scope === "week" ? `Week ${week ?? data.week ?? 1}` : "Overall"}
          </p>
          <div className="grid gap-5 sm:grid-cols-3 md:items-end">
            {top3.map((row) => (
              <div key={row.roll_no} className={row.rank === 1 ? "md:-translate-y-3" : ""}>
                <SpotlightCard row={row} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* tie-break disclosure */}
      <p className="mb-5 rounded-2xl border-[2.5px] border-ink bg-butter-tint px-4 py-3 font-mono text-[11px] leading-relaxed text-ink shadow-[3px_3px_0_#1a1714]">
        <strong className="font-display text-xs font-extrabold uppercase tracking-[0.08em]">
          Ranking rule:
        </strong>{" "}
        {data.tie_break_rule}
      </p>

      <div
        aria-busy={loading}
        className={`sticker-card overflow-hidden bg-card transition ${loading ? "opacity-60" : ""}`}
      >
        {/* header (desktop) */}
        <div className="hidden grid-cols-[56px_minmax(0,1fr)_90px_90px_130px] items-center gap-4 border-b-[3px] border-ink bg-paper-deep px-5 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft md:grid">
          <div>Rank</div>
          <div>Student</div>
          <div className="text-right">Merged PRs</div>
          <div className="text-right">Tasks</div>
          <div className="text-right">EXP</div>
        </div>

        <div className="divide-y-2 divide-ink/15">
          {filtered.map((row, i) => (
            <motion.div
              key={`${row.roll_no}-${row.rank}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, delay: Math.min(i * 0.035, 0.5) }}
            >
              <StudentRow row={row} />
            </motion.div>
          ))}

          {filtered.length === 0 && (
            <div className="px-5 py-12 text-center text-sm text-ink-soft">
              {query
                ? `No students match “${search.trim()}”.`
                : "No students have earned EXP in this scope yet."}
            </div>
          )}
        </div>
      </div>

      <p className="mx-auto mt-5 max-w-[720px] text-center font-mono text-[11px] leading-relaxed text-ink-soft">
        Generated {formatDateTime(data.generated_at)} (UTC) · EXP is awarded for
        merged pull requests and for the audited pre-platform baseline · streak =
        consecutive weeks completed back from the current week
      </p>
    </div>
  );
}

/* ------------------------------------------------------------- spotlight */

function SpotlightCard({ row }: { row: LeaderboardRow }) {
  const champion = row.rank === 1;
  const tilt = champion ? "" : row.rank === 2 ? "tilt-l" : "tilt-r";
  const chipTone = champion ? "bg-card" : "bg-paper-deep";
  const cardTone =
    row.rank === 1 ? "bg-butter" : row.rank === 2 ? "bg-sky-tint" : "bg-mint-tint";

  return (
    <Link
      href={`/students/${row.roll_no}`}
      className={`sticker-card sticker-lift group relative flex h-full flex-col p-5 sm:p-6 ${tilt} ${cardTone}`}
    >
      {champion && (
        <span className="absolute -top-3.5 right-4 z-10 inline-flex rotate-3 items-center gap-1 whitespace-nowrap rounded-full border-[3px] border-ink bg-grape px-3 py-1 font-mono text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink shadow-[3px_3px_0_#1a1714]">
          <span aria-hidden>👑</span>
          <span>#1 Leader</span>
        </span>
      )}

      <div className="flex items-center gap-3">
        <span className={champion ? "inline-flex animate-bob" : "inline-flex"}>
          <RankBadge rank={row.rank} size="lg" />
        </span>
        <div className="min-w-0">
          <div className="truncate font-display text-xl font-extrabold tracking-tight text-ink">
            {row.full_name}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded-md border-2 border-ink/25 bg-card/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
              {row.roll_no}
            </span>
            <StreakBadge streak={row.streak} size="sm" />
          </div>
        </div>
      </div>

      <div className="my-4 border-t-[2.5px] border-ink/80" />

      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <div>
          <div className="font-display text-4xl font-extrabold leading-none text-ink">
            {row.exp_total}
          </div>
          <div className="mt-1 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
            EXP
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          <span
            className={`rounded-full border-2 border-ink px-2 py-0.5 font-mono text-[11px] font-bold text-ink ${chipTone}`}
          >
            {row.merged_pr_count} PRs
          </span>
          <span
            className={`rounded-full border-2 border-ink px-2 py-0.5 font-mono text-[11px] font-bold text-ink ${chipTone}`}
          >
            {row.completed_task_count} tasks
          </span>
        </div>
      </div>

      <div className="mt-auto pt-4">
        <ProgressBar percent={row.progress_percent} height="h-1.5" />
      </div>
    </Link>
  );
}

/* ----------------------------------------------------------------- rows */

function StudentRow({ row }: { row: LeaderboardRow }) {
  return (
    <div className="relative grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 transition hover:bg-butter-tint/50 md:grid-cols-[56px_minmax(0,1fr)_90px_90px_130px]">
      <div className="flex justify-center md:justify-start">
        <RankBadge rank={row.rank} />
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Link
            href={`/students/${row.roll_no}`}
            className="min-w-0 truncate font-display text-[15px] font-extrabold tracking-tight text-ink after:absolute after:inset-0 after:z-0 after:content-['']"
          >
            {row.full_name}
          </Link>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="rounded-md border-2 border-ink/25 bg-paper-deep px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
            {row.roll_no}
          </span>
          <StreakBadge streak={row.streak} size="sm" />
          {row.github_username && (
            <a
              href={`https://github.com/${row.github_username}`}
              target="_blank"
              rel="noreferrer"
              className="relative z-10 inline-flex items-center gap-1 rounded-md border-2 border-ink/25 bg-card px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink transition hover:border-ink hover:bg-butter-tint"
            >
              @{row.github_username}
              <span aria-hidden>↗</span>
            </a>
          )}
        </div>
        <div className="mt-2 flex w-full max-w-[260px] items-center gap-2">
          <ProgressBar percent={row.progress_percent} height="h-1.5" />
          <span className="shrink-0 font-mono text-[10px] font-semibold text-ink-soft">
            {row.progress_percent}%
          </span>
        </div>
      </div>

      <div className="hidden text-right font-mono text-sm font-semibold text-ink-soft md:block">
        {row.merged_pr_count}
      </div>
      <div className="hidden text-right font-mono text-sm font-semibold text-ink-soft md:block">
        {row.completed_task_count}
      </div>

      <div className="flex justify-end">
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap rounded-full border-2 border-ink bg-butter px-2.5 py-1 font-mono text-xs font-extrabold text-ink shadow-[2px_2px_0_#1a1714] sm:px-3 sm:text-sm">
          {row.exp_total}
          <span className="text-[9px] font-bold uppercase tracking-[0.08em] sm:text-[10px]">
            EXP
          </span>
        </span>
      </div>
    </div>
  );
}
