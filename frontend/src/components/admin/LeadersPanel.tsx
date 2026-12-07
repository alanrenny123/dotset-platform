"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { browserFetch } from "@/lib/api";
import RankBadge from "@/components/RankBadge";

interface LeaderRow {
  rank: number;
  roll_no: string;
  full_name: string;
  github_username: string | null;
  exp_total: number;
  merged_pr_count: number;
  completed_task_count: number;
  last_merge_at: string | null;
}

export default function LeadersPanel() {
  const [week, setWeek] = useState(1);
  const [leaders, setLeaders] = useState<LeaderRow[]>([]);
  const [overall, setOverall] = useState<LeaderRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (w: number) => {
    setLoading(true);
    try {
      const [weekly, overallRes] = await Promise.all([
        browserFetch<{ items: LeaderRow[] }>(
          `/api/leaderboard?scope=week&week=${w}`,
        ),
        browserFetch<{ items: LeaderRow[] }>("/api/leaderboard?scope=overall"),
      ]);
      setLeaders(weekly.items);
      setOverall(overallRes.items.slice(0, 5));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load leaders");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(week);
  }, [week, load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Weekly leaders</h2>
          <p className="text-xs text-muted">
            EXP earned only from pull requests merged during the selected week.
          </p>
        </div>
        <select
          value={week}
          onChange={(e) => setWeek(Number(e.target.value))}
          className="rounded-xl border border-edge bg-surface px-4 py-2.5 text-sm outline-none focus:border-indigo-500/50"
        >
          {Array.from({ length: 15 }, (_, i) => i + 1).map((w) => (
            <option key={w} value={w}>
              Week {w}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* weekly */}
        <div className="overflow-hidden rounded-2xl border border-edge bg-surface/50">
          <div className="border-b border-edge bg-surface-2/50 px-5 py-3.5 text-sm font-semibold">
            Week {week} standings
          </div>
          <div className="divide-y divide-edge/70">
            {loading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="skeleton mx-5 my-3 h-14" />
              ))
            ) : leaders.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-muted">
                No EXP earned in week {week} yet.
              </div>
            ) : (
              leaders.map((row) => (
                <Link
                  key={row.roll_no}
                  href={`/students/${row.roll_no}`}
                  className="flex items-center gap-3 px-5 py-3.5 transition hover:bg-indigo-500/[0.07]"
                >
                  <RankBadge rank={row.rank ?? 0} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {row.full_name}
                    </div>
                    <div className="text-[11px] text-muted">
                      {row.roll_no} · {row.merged_pr_count} merged PRs
                    </div>
                  </div>
                  <div className="font-mono text-sm font-bold">{row.exp_total}</div>
                </Link>
              ))
            )}
          </div>
        </div>

        {/* overall top 5 */}
        <div className="overflow-hidden rounded-2xl border border-edge bg-surface/50">
          <div className="border-b border-edge bg-surface-2/50 px-5 py-3.5 text-sm font-semibold">
            Overall top 5
          </div>
          <div className="divide-y divide-edge/70">
            {overall.map((row) => (
              <Link
                key={row.roll_no}
                href={`/students/${row.roll_no}`}
                className="flex items-center gap-3 px-5 py-3.5 transition hover:bg-indigo-500/[0.07]"
              >
                <RankBadge rank={row.rank ?? 0} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {row.full_name}
                  </div>
                  <div className="text-[11px] text-muted">
                    {row.roll_no} · {row.completed_task_count} tasks
                  </div>
                </div>
                <div className="font-mono text-sm font-bold">{row.exp_total}</div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
