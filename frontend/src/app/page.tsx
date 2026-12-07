import Link from "next/link";
import { Suspense } from "react";
import { api } from "@/lib/api";
import Reveal from "@/components/Reveal";
import CountUp from "@/components/CountUp";
import RankBadge from "@/components/RankBadge";
import ProgressBar from "@/components/ProgressBar";
import { CardSkeleton } from "@/components/Skeleton";
import type { PlatformSummary } from "@/lib/api";

export const metadata = { title: "DOTSET — GitHub-verified cohort operations" };

/* ------------------------------------------------------------------ hero */

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="grid-bg pointer-events-none absolute inset-0" />
      <div className="pointer-events-none absolute -top-32 left-1/4 h-80 w-80 rounded-full bg-indigo-600/25 blur-[110px] animate-drift" />
      <div className="pointer-events-none absolute -right-20 top-20 h-72 w-72 rounded-full bg-cyan-500/15 blur-[100px] animate-drift [animation-delay:-7s]" />

      <div className="relative mx-auto max-w-7xl px-4 pb-20 pt-20 sm:px-6 md:pb-28 md:pt-28">
        <Reveal>
          <span className="inline-flex items-center gap-2 rounded-full border border-indigo-500/40 bg-indigo-500/10 px-4 py-1.5 text-xs font-medium text-indigo-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse-glow" />
            Live from the official GitHub repository
          </span>
        </Reveal>

        <Reveal delay={0.08}>
          <h1 className="mt-6 max-w-4xl text-4xl font-bold leading-[1.08] tracking-tight sm:text-6xl md:text-7xl">
            Not a leaderboard.
            <br />
            <span className="gradient-text">A cohort operations platform.</span>
          </h1>
        </Reveal>

        <Reveal delay={0.16}>
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
            DOTSET verifies every contribution against the public GitHub record of
            Dotset&apos;s <strong className="text-foreground">Data Engineering Sprint 1</strong> —
            curriculum tracking, merged-PR verification, an auditable EXP ledger and
            weekly leadership tooling. No self-reported points. No guesswork.
          </p>
        </Reveal>

        <Reveal delay={0.24}>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link
              href="/leaderboard"
              className="group relative overflow-hidden rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 px-7 py-3.5 text-sm font-semibold text-white shadow-[0_8px_30px_rgba(99,102,241,0.35)] transition hover:shadow-[0_8px_36px_rgba(99,102,241,0.55)]"
            >
              <span className="relative z-10">View leaderboard →</span>
              <span className="absolute inset-0 -translate-x-full bg-white/20 transition-transform duration-500 group-hover:translate-x-full" />
            </Link>
            <Link
              href="/curriculum"
              className="rounded-xl border border-edge bg-surface px-7 py-3.5 text-sm font-semibold text-foreground transition hover:border-indigo-500/50"
            >
              Explore the curriculum
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ stats */

async function LiveStats() {
  const summary: PlatformSummary = await api.summary();

  const stats = [
    { label: "Students enrolled", value: summary.students, suffix: "" },
    { label: "Curriculum tasks", value: summary.tasks, suffix: "" },
    { label: "Merged pull requests", value: summary.total_merged_prs, suffix: "" },
    { label: "EXP awarded", value: summary.total_exp_awarded, suffix: "" },
  ];

  return (
    <section className="mx-auto -mt-10 max-w-7xl px-4 sm:px-6">
      <Reveal>
        <div className="glass grid grid-cols-2 gap-px overflow-hidden rounded-2xl md:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="bg-surface/60 px-6 py-7 text-center">
              <div className="text-3xl font-bold tracking-tight sm:text-4xl">
                <CountUp value={s.value} suffix={s.suffix} />
              </div>
              <div className="mt-1.5 text-xs font-medium uppercase tracking-wider text-muted sm:text-sm">
                {s.label}
              </div>
            </div>
          ))}
        </div>
      </Reveal>

      <Reveal delay={0.1}>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-muted">
          <span>
            Cohort: <strong className="text-foreground">{summary.cohort_name}</strong>
          </span>
          <span>·</span>
          <span>{summary.weeks} weeks</span>
          <span>·</span>
          <span>
            {summary.completed_tasks} task records verified
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                summary.open_verification_items > 0 ? "bg-amber-400" : "bg-emerald-400"
              }`}
            />
            {summary.open_verification_items} item
            {summary.open_verification_items === 1 ? "" : "s"} awaiting verification
          </span>
        </div>
      </Reveal>
    </section>
  );
}

function StatsFallback() {
  return (
    <section className="mx-auto -mt-10 max-w-7xl px-4 sm:px-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-28" />
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ steps */

const STEPS = [
  {
    n: "01",
    title: "Students ship work on GitHub",
    body: "Every task becomes a branch and a pull request against the official cohort repository. No points are claimed by hand.",
  },
  {
    n: "02",
    title: "DOTSET verifies every merge",
    body: "The sync pipeline reads the public GitHub API every 15 minutes. Only closed pull requests with a real merge timestamp earn EXP — 4 per merged PR.",
  },
  {
    n: "03",
    title: "Ambiguity goes to review",
    body: "Unknown contributors and undeclared task IDs land in the verification queue for an administrator. Nothing is ever invented or guessed.",
  },
];

function HowItWorks() {
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <Reveal>
        <p className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-indigo-400">
          How verification works
        </p>
        <h2 className="mt-3 text-center text-3xl font-bold tracking-tight sm:text-4xl">
          From pull request to podium
        </h2>
      </Reveal>

      <div className="mt-14 grid gap-6 md:grid-cols-3">
        {STEPS.map((step, i) => (
          <Reveal key={step.n} delay={i * 0.1}>
            <div className="group relative h-full overflow-hidden rounded-2xl border border-edge bg-surface/50 p-7 transition hover:border-indigo-500/40">
              <div className="absolute -right-6 -top-6 text-7xl font-black text-indigo-500/10 transition group-hover:text-indigo-500/20">
                {step.n}
              </div>
              <div className="relative">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/25 to-cyan-500/25 text-sm font-bold text-indigo-300 ring-1 ring-indigo-500/30">
                  {step.n}
                </span>
                <h3 className="mt-5 text-lg font-semibold">{step.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-muted">{step.body}</p>
              </div>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- podium */

async function Podium() {
  const board = await api.leaderboard("overall");
  const top3 = board.items.slice(0, 3);
  const order = [1, 0, 2]; // second, first, third — visual podium
  const heights = ["md:h-36", "md:h-44", "md:h-32"];

  if (top3.length === 0) return null;

  return (
    <section className="border-y border-edge bg-surface/30">
      <div className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
        <Reveal>
          <p className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-cyan-400">
            Current standings
          </p>
          <h2 className="mt-3 text-center text-3xl font-bold tracking-tight sm:text-4xl">
            Top of the cohort
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-center text-sm text-muted">
            {board.tie_break_rule}
          </p>
        </Reveal>

        <div className="mx-auto mt-14 flex max-w-3xl flex-col items-stretch gap-4 sm:flex-row sm:items-end sm:justify-center">
          {order
            .filter((i) => i < top3.length)
            .map((i, visualIndex) => {
              const row = top3[i];
              return (
                <Reveal key={row.roll_no} delay={visualIndex * 0.12} className="flex-1 sm:max-w-[240px]">
                  <Link
                    href={`/students/${row.roll_no}`}
                    className={`group flex flex-col items-center rounded-t-2xl border border-edge bg-gradient-to-b from-surface-2 to-surface px-4 pt-7 pb-5 text-center transition hover:border-indigo-500/50 ${heights[i]}`}
                  >
                    <RankBadge rank={row.rank} size="lg" />
                    <div className="mt-3 truncate text-base font-semibold group-hover:text-indigo-300">
                      {row.full_name}
                    </div>
                    <div className="text-xs text-muted">{row.roll_no}</div>
                    <div className="mt-auto pt-4">
                      <div className="text-2xl font-bold gradient-text">{row.exp_total}</div>
                      <div className="text-[11px] uppercase tracking-wider text-muted">EXP</div>
                    </div>
                  </Link>
                </Reveal>
              );
            })}
        </div>

        <Reveal delay={0.3}>
          <div className="mt-10 text-center">
            <Link
              href="/leaderboard"
              className="text-sm font-semibold text-indigo-400 transition hover:text-indigo-300"
            >
              See the full leaderboard ({board.items.length} students) →
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function PodiumFallback() {
  return (
    <section className="border-y border-edge bg-surface/30">
      <div className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
        <CardSkeleton rows={3} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ rules */

const RULES = [
  { icon: "🔀", title: "1 merged PR = 4 EXP", body: "One pull request, one payment — whether it declares one task or five." },
  { icon: "🚫", title: "Closed ≠ merged", body: "A closed pull request without a merge timestamp earns exactly zero." },
  { icon: "🧾", title: "Three separate metrics", body: "Task completions, merged PRs and EXP are tracked independently, never conflated." },
  { icon: "🔍", title: "Never invented", body: "Ambiguous declarations go to the verification queue for human review." },
  { icon: "⚖️", title: "Deterministic ranking", body: "EXP descending, then earliest last merge, then roll number — the rule is published." },
  { icon: "🔐", title: "Public data only", body: "The platform reads the public GitHub API. No company credentials, no webhooks." },
];

function Rules() {
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <Reveal>
        <h2 className="text-center text-3xl font-bold tracking-tight sm:text-4xl">
          Rules enforced by the database
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-center text-sm text-muted">
          Business rules are constraints, not conventions — a bug in application
          code still cannot award EXP twice for the same pull request.
        </p>
      </Reveal>

      <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {RULES.map((rule, i) => (
          <Reveal key={rule.title} delay={(i % 3) * 0.08}>
            <div className="h-full rounded-2xl border border-edge bg-surface/40 p-6 transition hover:border-cyan-500/30">
              <div className="text-2xl">{rule.icon}</div>
              <h3 className="mt-3 font-semibold">{rule.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{rule.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------- CTA */

function Cta() {
  return (
    <section className="mx-auto max-w-7xl px-4 pb-24 sm:px-6">
      <Reveal>
        <div className="relative overflow-hidden rounded-3xl border border-indigo-500/30 bg-gradient-to-br from-indigo-600/25 via-surface to-cyan-600/15 px-8 py-14 text-center sm:px-14">
          <div className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-indigo-500/25 blur-[80px]" />
          <h2 className="relative text-3xl font-bold tracking-tight sm:text-4xl">
            Track your sprint. Prove your work.
          </h2>
          <p className="relative mx-auto mt-4 max-w-xl text-sm text-muted sm:text-base">
            Every rank on DOTSET is backed by a merged pull request you can open on
            GitHub and verify yourself.
          </p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <Link
              href="/activity"
              className="rounded-xl bg-white px-6 py-3 text-sm font-semibold text-slate-900 transition hover:bg-slate-200"
            >
              Browse GitHub activity
            </Link>
            <Link
              href="/leaderboard"
              className="rounded-xl border border-white/25 bg-white/5 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
            >
              Open leaderboard
            </Link>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

/* ------------------------------------------------------------------ page */

export default function HomePage() {
  return (
    <>
      <Hero />
      <Suspense fallback={<StatsFallback />}>
        <LiveStats />
      </Suspense>
      <HowItWorks />
      <Suspense fallback={<PodiumFallback />}>
        <Podium />
      </Suspense>
      <Rules />
      <Cta />
    </>
  );
}
