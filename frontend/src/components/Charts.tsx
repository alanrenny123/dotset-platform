"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { PRHistoryItem } from "@/lib/api";
import { formatDate } from "@/lib/format";

/** Weekly EXP growth chart (Recharts, client-only). */
export function ExpChart({ data }: { data: { week: string; exp: number }[] }) {
  if (data.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center text-sm text-muted">
        No EXP earned yet — the chart appears after the first merged pull request.
      </div>
    );
  }

  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1c2740" vertical={false} />
          <XAxis
            dataKey="week"
            tick={{ fill: "#8b98b8", fontSize: 11 }}
            axisLine={{ stroke: "#1c2740" }}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: "#8b98b8", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "rgba(99,102,241,0.08)" }}
            contentStyle={{
              background: "#0c1220",
              border: "1px solid #1c2740",
              borderRadius: 10,
              color: "#e6ecf8",
              fontSize: 12,
            }}
            formatter={(value) => [`${value} EXP`, "Earned"]}
          />
          <Bar
            dataKey="exp"
            fill="url(#expGradient)"
            radius={[6, 6, 0, 0]}
            maxBarSize={38}
          />
          <defs>
            <linearGradient id="expGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#818cf8" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
          </defs>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** PR history list with merge state, EXP and extracted task IDs. */
export function PrHistoryList({ prs }: { prs: PRHistoryItem[] }) {
  if (prs.length === 0) {
    return (
      <div className="rounded-xl border border-edge bg-surface/40 px-4 py-8 text-center text-sm text-muted">
        No pull requests recorded yet.
      </div>
    );
  }

  return (
    <ul className="space-y-3">
      {prs.map((pr) => (
        <li
          key={pr.pr_number}
          className="rounded-xl border border-edge bg-surface/40 p-4 transition hover:border-indigo-500/40"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                    pr.merged
                      ? "bg-emerald-500/15 text-emerald-400"
                      : pr.state === "open"
                        ? "bg-sky-500/15 text-sky-400"
                        : "bg-rose-500/15 text-rose-400"
                  }`}
                >
                  {pr.merged ? "merged" : pr.state === "open" ? "open" : "closed"}
                </span>
                <a
                  href={pr.html_url ?? "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs text-muted hover:text-indigo-300"
                >
                  #{pr.pr_number}
                </a>
                {pr.merged_at && (
                  <span className="text-xs text-muted">
                    {formatDate(pr.merged_at)}
                  </span>
                )}
              </div>
              <p className="mt-1.5 truncate text-sm font-medium" title={pr.title ?? ""}>
                {pr.title ?? "(no title)"}
              </p>
              {pr.tasks.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {pr.tasks.map((t) => (
                    <span
                      key={t}
                      className="rounded-md bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[11px] text-indigo-300"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="shrink-0 text-right">
              <div
                className={`font-mono text-sm font-bold ${
                  pr.exp_awarded > 0 ? "text-emerald-400" : "text-muted"
                }`}
              >
                +{pr.exp_awarded}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-muted">EXP</div>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
