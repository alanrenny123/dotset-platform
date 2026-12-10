"use client";

import { useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { PRHistoryItem } from "@/lib/api";
import { formatDate } from "@/lib/format";

type ChartTooltipEntry = {
  dataKey?: string | number;
  name?: string | number;
  value?: number | string;
  color?: string;
  payload?: { fill?: string };
};

/** Wobblebox chip used by every chart tooltip. */
function WobbleTooltip({
  active,
  payload,
  label,
  mode,
}: {
  active?: boolean;
  payload?: ChartTooltipEntry[];
  label?: string | number;
  mode: "progress" | "exp";
}) {
  if (!active || !payload?.length) return null;
  const total =
    mode === "progress"
      ? payload.reduce(
          (sum, entry) => sum + (typeof entry.value === "number" ? entry.value : 0),
          0,
        )
      : 0;

  return (
    <div className="rounded-xl border-[3px] border-ink bg-card px-3 py-2 shadow-[4px_4px_0_#1a1714]">
      {label !== undefined && label !== "" && (
        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-ink-soft">
          {label}
        </p>
      )}
      {payload.map((entry) => (
        <p
          key={String(entry.dataKey)}
          className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-ink"
        >
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-[3px] border border-ink"
            style={{ background: entry.color ?? entry.payload?.fill ?? "#1a1714" }}
          />
          <span>{entry.name}:</span>
          <span className="font-mono font-bold">{entry.value}</span>
        </p>
      ))}
      {mode === "progress" && (
        <p className="mt-1 border-t border-ink/15 pt-1 font-mono text-[10px] font-bold text-ink-soft">
          Total: {total} tasks
        </p>
      )}
    </div>
  );
}

/**
 * Cohort EXP-by-week bars (admin weekly reports). Kept for the admin panel;
 * student profiles use `ExpActivityChart` instead.
 */
export function ExpChart({ data }: { data: { week: string; exp: number }[] }) {
  if (data.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center rounded-2xl border-2 border-dashed border-ink/25 bg-paper px-6 text-center text-sm text-ink-soft">
        No EXP earned yet — the chart appears after the first merged pull request.
      </div>
    );
  }

  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 10, left: -4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e4d9c6" vertical={false} />
          <XAxis
            dataKey="week"
            tick={{ fill: "#5b544b", fontSize: 9, fontFamily: "var(--font-jetbrains)" }}
            axisLine={{ stroke: "#1a1714", strokeWidth: 2 }}
            tickLine={false}
            tickMargin={4}
            minTickGap={4}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: "#5b544b", fontSize: 10 }}
            axisLine={{ stroke: "#1a1714", strokeWidth: 2 }}
            tickLine={false}
            width={30}
          />
          <Tooltip
            cursor={{ fill: "rgba(255,90,54,0.10)" }}
            content={<WobbleTooltip mode="exp" />}
          />
          <Bar dataKey="exp" name="EXP" radius={[6, 6, 0, 0]} maxBarSize={38}>
            {data.map((entry, index) => (
              <Cell
                key={`${entry.week}-${index}`}
                fill={index % 2 === 0 ? "#ff5a36" : "#ffc93c"}
                stroke="#1a1714"
                strokeWidth={1.5}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type ExpPeriod = { key: string; label: string; exp: number };
type ActivityView = "month" | "week";

const MONTH_LABEL = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** All merged PR dates (UTC), oldest first. */
function mergedDates(prs: PRHistoryItem[]): Date[] {
  return prs
    .filter((pr) => pr.merged && pr.merged_at)
    .map((pr) => new Date(pr.merged_at as string))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Calendar month + ISO week for a UTC date. */
function isoWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

function weekKey(date: Date): string {
  const { year, week } = isoWeek(date);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** +4 EXP per merged PR, zero-filled from the first PR month to this month. */
function buildMonthlySeries(prs: PRHistoryItem[]): ExpPeriod[] {
  const dates = mergedDates(prs);
  if (dates.length === 0) return [];

  const counts = new Map<string, number>();
  for (const date of dates) {
    const key = monthKey(date);
    counts.set(key, (counts.get(key) ?? 0) + 4);
  }

  const now = new Date();
  const series: ExpPeriod[] = [];
  let cursor = Date.UTC(dates[0].getUTCFullYear(), dates[0].getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);

  while (cursor <= end) {
    const date = new Date(cursor);
    const key = monthKey(date);
    series.push({ key, label: MONTH_LABEL.format(date), exp: counts.get(key) ?? 0 });
    cursor = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }

  return series;
}

/** +4 EXP per merged PR, zero-filled from the first PR week to this week. */
function buildWeeklySeries(prs: PRHistoryItem[]): ExpPeriod[] {
  const dates = mergedDates(prs);
  if (dates.length === 0) return [];

  const counts = new Map<string, number>();
  for (const date of dates) {
    const key = weekKey(date);
    counts.set(key, (counts.get(key) ?? 0) + 4);
  }

  const now = new Date();
  const currentKey = weekKey(now);
  const series: ExpPeriod[] = [];
  const seen = new Set<string>();
  let cursor = dates[0].getTime();

  // Step a full ISO week at a time so zero weeks stay in the series.
  for (let guard = 0; guard < 260; guard += 1) {
    const date = new Date(cursor);
    const key = weekKey(date);
    if (!seen.has(key)) {
      seen.add(key);
      series.push({
        key,
        label: `W${isoWeek(date).week}`,
        exp: counts.get(key) ?? 0,
      });
    }
    if (key === currentKey || cursor > now.getTime() + 7 * 86_400_000) break;
    cursor += 7 * 86_400_000;
  }

  return series;
}

/**
 * EXP activity per period (not cumulative). Merged PRs are worth +4 EXP each;
 * inactive months/weeks are zero-filled so drops are visible.
 */
export function ExpActivityChart({
  prs,
  expTotal,
}: {
  prs: PRHistoryItem[];
  expTotal: number;
}) {
  const [view, setView] = useState<ActivityView>("month");
  const hasMerged = mergedDates(prs).length > 0;
  const data = hasMerged
    ? view === "month"
      ? buildMonthlySeries(prs)
      : buildWeeklySeries(prs)
    : [];

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">
            EXP activity
          </h2>
          <p className="eyebrow mt-1 text-[10px]">
            {view === "month" ? "EXP earned per month (UTC)" : "EXP earned per ISO week (UTC)"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Activity grouping">
          <button
            type="button"
            onClick={() => setView("month")}
            aria-pressed={view === "month"}
            className={`sticker-btn px-3 py-1.5 text-[10px] font-bold sm:text-[11px] ${
              view === "month"
                ? "bg-tomato text-ink"
                : "bg-card text-ink-soft hover:text-ink"
            }`}
          >
            By Month
          </button>
          <button
            type="button"
            onClick={() => setView("week")}
            aria-pressed={view === "week"}
            className={`sticker-btn px-3 py-1.5 text-[10px] font-bold sm:text-[11px] ${
              view === "week" ? "bg-butter text-ink" : "bg-card text-ink-soft hover:text-ink"
            }`}
          >
            By Week
          </button>
        </div>
      </div>

      {!hasMerged ? (
        <div className="mt-4 flex h-60 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-ink/25 bg-paper px-6 text-center">
          <p className="font-display text-base font-extrabold text-ink">
            No merged PRs recorded yet
          </p>
          <p className="mt-1.5 max-w-sm text-sm text-ink-soft">
            EXP activity appears once a pull request is merged.
          </p>
          {expTotal > 0 && (
            <p className="mt-2 max-w-sm text-xs text-ink-soft">
              {expTotal} EXP on this profile came from historical backfill, so it isn&apos;t
              shown in the per-period activity chart.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-4 h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 26, left: -4, bottom: 4 }}>
              <defs>
                <linearGradient id="expActivityFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#ff5a36" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="#ff5a36" stopOpacity={0.03} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e4d9c6" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{
                  fill: "#5b544b",
                  fontSize: 9,
                  fontFamily: "var(--font-jetbrains)",
                }}
                axisLine={{ stroke: "#1a1714", strokeWidth: 2 }}
                tickLine={false}
                tickMargin={4}
                minTickGap={20}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "#5b544b", fontSize: 9 }}
                axisLine={{ stroke: "#1a1714", strokeWidth: 2 }}
                tickLine={false}
                width={30}
                domain={[0, "auto"]}
              />
              <Tooltip
                cursor={{ stroke: "#1a1714", strokeWidth: 1, strokeDasharray: "3 3" }}
                content={<WobbleTooltip mode="exp" />}
              />
              <Area
                type="monotone"
                dataKey="exp"
                name="EXP earned"
                stroke="#ff5a36"
                strokeWidth={2.5}
                fill="url(#expActivityFill)"
                dot={{ r: 3, fill: "#1a1714", stroke: "#1a1714", strokeWidth: 1 }}
                activeDot={{ r: 5, fill: "#ff5a36", stroke: "#1a1714", strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

/** PR history list with merge state, EXP and extracted task IDs. */
export function PrHistoryList({ prs }: { prs: PRHistoryItem[] }) {
  if (prs.length === 0) {
    return (
      <div className="rounded-2xl border-2 border-dashed border-ink/25 bg-paper px-4 py-8 text-center text-sm text-ink-soft">
        No pull requests recorded yet.
      </div>
    );
  }

  return (
    <ul className="space-y-3">
      {prs.map((pr) => (
        <li
          key={pr.pr_number}
          className="rounded-2xl border-[2.5px] border-ink bg-paper px-3.5 py-3 shadow-[3px_3px_0_#1a1714] transition hover:bg-butter-tint/45 sm:px-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full border-2 border-ink/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-ink ${
                    pr.merged
                      ? "bg-mint-tint"
                      : pr.state === "open"
                        ? "bg-sky-tint"
                        : "bg-tomato-tint"
                  }`}
                >
                  {pr.merged ? "merged" : pr.state === "open" ? "open" : "closed"}
                </span>
                <a
                  href={pr.html_url ?? "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs font-bold text-ink transition hover:text-tomato"
                >
                  #{pr.pr_number}
                </a>
                {pr.merged_at && (
                  <span className="font-mono text-[11px] text-ink-soft">
                    {formatDate(pr.merged_at)}
                  </span>
                )}
              </div>
              <p className="mt-1.5 truncate text-sm font-semibold text-ink" title={pr.title ?? ""}>
                {pr.title ?? "(no title)"}
              </p>
              {pr.tasks.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {pr.tasks.map((t) => (
                    <span
                      key={t}
                      className="rounded-md border border-ink/20 bg-butter-tint px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="shrink-0 text-right">
              <span
                className={`inline-flex items-baseline gap-0.5 rounded-full border-2 border-ink px-2.5 py-0.5 font-mono text-xs font-extrabold text-ink shadow-[2px_2px_0_#1a1714] ${
                  pr.exp_awarded > 0 ? "bg-butter" : "bg-paper-deep text-ink-soft"
                }`}
              >
                {pr.exp_awarded > 0 ? "+" : ""}
                {pr.exp_awarded}
                <span className="ml-0.5 text-[8px] font-bold uppercase tracking-[0.08em]">
                  EXP
                </span>
              </span>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
