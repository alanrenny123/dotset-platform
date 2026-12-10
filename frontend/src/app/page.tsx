import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { api } from "@/lib/api";
import Reveal from "@/components/Reveal";
import CountUp from "@/components/CountUp";
import RankBadge from "@/components/RankBadge";
import ProgressBar from "@/components/ProgressBar";
import PhysicsHeroArena from "@/components/PhysicsHeroArena";
import RuleDeck from "@/components/RuleDeck";
import CapabilityVignette, { type VignetteKind } from "@/components/CapabilityVignettes";
import { CardSkeleton } from "@/components/Skeleton";
import type { PlatformSummary } from "@/lib/api";

export const metadata = { title: "DOTSET — GitHub-verified cohort operations" };

/* ------------------------------------------------------------------ hero */

function Hero() {
  return (
    <section className="relative overflow-hidden pb-14 pt-10 sm:pt-14">
      <div className="relative mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <Reveal>
            <span className="eyebrow inline-flex items-center gap-2 rounded-full border-[3px] border-ink bg-card px-4 py-1.5 shadow-[3px_3px_0_#1a1714]">
              <span className="h-2 w-2 rounded-full bg-mint" />
              Live from the official GitHub repository
            </span>
          </Reveal>

          <Reveal delay={0.08}>
            <h1 className="mt-6 font-display text-[36px] font-extrabold leading-[1.05] tracking-tight sm:text-5xl lg:text-[56px] lg:leading-[1.0]">
              Not a leaderboard.
              <br />
              <span className="gradient-text">A cohort operations platform.</span>
            </h1>
          </Reveal>

          <Reveal delay={0.16}>
            <p className="mx-auto mt-5 max-w-[620px] text-lg font-medium leading-relaxed text-ink-soft">
              DOTSET verifies every contribution against the public GitHub record of
              Dotset&apos;s <strong className="text-ink">Data Engineering Sprint 1</strong> —
              curriculum tracking, merged-PR verification, an auditable EXP ledger and
              weekly leadership tooling. No self-reported points. No guesswork.
            </p>
          </Reveal>

          <Reveal delay={0.24}>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/leaderboard"
                className="sticker-btn bg-tomato px-7 py-3.5 text-sm font-bold text-ink"
              >
                View leaderboard →
              </Link>
              <Link
                href="/curriculum"
                className="sticker-btn bg-card px-7 py-3.5 text-sm font-bold text-ink"
              >
                Explore the curriculum
              </Link>
            </div>
            <p className="mt-4 text-sm text-ink-soft">
              118 tasks · 15 weeks · public GitHub data only
            </p>
          </Reveal>
        </div>

        <Reveal delay={0.3} className="mt-10">
          <PhysicsHeroArena />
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
    <section className="mx-auto -mt-4 max-w-[1200px] px-4 sm:px-6">
      <Reveal>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
          {stats.map((s, i) => (
            <div
              key={s.label}
              className={`sticker-card px-5 py-6 text-center ${
                ["bg-tomato-tint", "bg-butter-tint", "bg-mint-tint", "bg-sky-tint"][i]
              }`}
            >
              <div className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
                <CountUp value={s.value} suffix={s.suffix} />
              </div>
              <div className="mt-1.5 text-xs font-semibold uppercase tracking-wider text-ink-soft">
                {s.label}
              </div>
            </div>
          ))}
        </div>
      </Reveal>

      <Reveal delay={0.1}>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-ink-soft">
          <span>
            Cohort: <strong className="text-ink">{summary.cohort_name}</strong>
          </span>
          <span>·</span>
          <span>{summary.weeks} weeks</span>
          <span>·</span>
          <span>{summary.completed_tasks} task records verified</span>
          <span>·</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                summary.open_verification_items > 0 ? "bg-butter" : "bg-mint"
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
    <section className="mx-auto -mt-4 max-w-[1200px] px-4 sm:px-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-28" />
        ))}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- marquee */

const MARQUEE_ITEMS: [label: string, tone: string][] = [
  ["19 Students", "bg-tomato"],
  ["118 Curriculum Tasks", "bg-mint"],
  ["4 EXP per Merged PR", "bg-sky-500"],
  ["Option 1 Streaks", "bg-grape"],
  ["15-Min GitHub Sync", "bg-butter"],
  ["Week Deadlines", "bg-tomato"],
  ["Snapshot Freeze", "bg-mint"],
  ["Random Spot-Checks", "bg-sky-500"],
];

function Marquee() {
  return (
    <div
      className="marquee-band mt-12 overflow-hidden border-y-[3px] border-ink bg-butter py-4"
      aria-label="DOTSET highlights"
    >
      <div className="marquee-track flex">
        {[0, 1].map((copy) => (
          <div
            key={copy}
            aria-hidden={copy === 1}
            className="flex shrink-0 items-center gap-8 pr-8"
          >
            {MARQUEE_ITEMS.map(([label, tone]) => (
              <span key={label} className="flex items-center gap-3 whitespace-nowrap">
                <span className={`h-3 w-3 rotate-45 border-2 border-ink ${tone}`} />
                <span className="font-display text-sm font-extrabold uppercase tracking-[0.06em] text-ink sm:text-base">
                  {label}
                </span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------- section header */

function SectionHead({
  eyebrow,
  title,
  intro,
  tone = "tomato",
}: {
  eyebrow: string;
  title: string;
  intro?: string;
  tone?: "tomato" | "sky";
}) {
  return (
    <Reveal>
      <p className={`eyebrow text-center ${tone === "sky" ? "text-sky-400" : "text-indigo-400"}`}>
        {eyebrow}
      </p>
      <h2 className="mt-3 text-center font-display text-3xl font-extrabold leading-[1.04] tracking-tight sm:text-5xl lg:text-6xl">
        {title}
      </h2>
      {intro && (
        <p className="mx-auto mt-4 max-w-[560px] text-center text-lg text-ink-soft">{intro}</p>
      )}
    </Reveal>
  );
}

/* ------------------------------------------------------------------ steps */

function StickerChip({
  children,
  size = "sm",
}: {
  children: ReactNode;
  size?: "sm" | "lg";
}) {
  return (
    <span
      className={`inline-flex items-center gap-2 whitespace-nowrap rounded-full border-[3px] border-ink bg-card font-mono font-bold text-ink shadow-[3px_3px_0_#1a1714] ${
        size === "lg" ? "px-5 py-2 text-sm sm:text-base" : "px-4 py-1.5 text-xs"
      }`}
    >
      {children}
    </span>
  );
}

const STEPS = [
  {
    n: "01",
    title: "Students ship work on GitHub",
    body: "Every task becomes a branch and a pull request against the official cohort repository. No points are claimed by hand.",
    accent: "bg-tomato",
    tilt: "tilt-a",
  },
  {
    n: "02",
    title: "DOTSET verifies every merge",
    body: "The sync pipeline reads the public GitHub API every 15 minutes. Only closed pull requests with a real merge timestamp earn EXP — 4 per merged PR.",
    accent: "bg-sky-500",
    tilt: "tilt-b",
  },
  {
    n: "03",
    title: "Ambiguity goes to review",
    body: "Unknown contributors and undeclared task IDs land in the verification queue for an administrator. Nothing is ever invented or guessed.",
    accent: "bg-mint",
    tilt: "tilt-c",
  },
];

const STEP_CHIPS = [
  { icon: "", label: "Branch → PR" },
  { icon: "⚡", label: "15m Public Sync" },
  { icon: "🔍", label: "Human Review" },
];

function HowItWorks() {
  return (
    <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
      <SectionHead
        eyebrow="How verification works"
        title="From pull request to podium"
      />

      <Reveal delay={0.08} className="mt-7">
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {STEP_CHIPS.map((chip) => (
            <StickerChip key={chip.label} size="lg">
              {chip.icon && <span aria-hidden>{chip.icon}</span>}
              {chip.label}
            </StickerChip>
          ))}
        </div>
      </Reveal>

      <div className="mt-12 grid gap-6 md:grid-cols-3">
        {STEPS.map((step, i) => (
          <Reveal key={step.n} delay={i * 0.1}>
            <div className="relative h-full">
              <div
                className={`sticker-card sticker-lift relative flex h-full min-h-[240px] flex-col overflow-hidden bg-card sm:min-h-[280px] ${step.tilt}`}
              >
                <div aria-hidden className={`h-2 w-full shrink-0 ${step.accent}`} />
                <div className="flex flex-1 flex-col p-5 sm:p-9">
                  <span
                    className="inline-flex h-11 w-11 animate-bob items-center justify-center rounded-xl border-[3px] border-ink bg-butter font-mono text-sm font-bold text-ink shadow-[3px_3px_0_#1a1714]"
                    style={{ animationDelay: `${i * 0.5}s` }}
                  >
                    {step.n}
                  </span>
                  <h3 className="mt-5 font-display text-xl font-bold">{step.title}</h3>
                  <p className="mt-3 text-base leading-relaxed text-ink">{step.body}</p>
                </div>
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
  const totalExp = board.items.reduce((sum, row) => sum + row.exp_total, 0);
  const leaderLead = top3[1] ? top3[0].exp_total - top3[1].exp_total : 0;

  if (top3.length === 0) return null;

  return (
    <section className="border-y-[3px] border-ink bg-paper-deep">
      <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
        <SectionHead eyebrow="Current standings" title="Top of the cohort" tone="sky" />

        <Reveal delay={0.06}>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <StickerChip size="lg">{board.items.length} students ranked</StickerChip>
            <StickerChip size="lg">{totalExp} EXP earned</StickerChip>
            <StickerChip size="lg">
              <span
                aria-hidden
                className="text-[15px] leading-none text-butter"
                style={{ WebkitTextStroke: "1px #1a1714" }}
              >
                ★
              </span>
              4 EXP per merged PR
            </StickerChip>
          </div>
        </Reveal>

        <div className="mx-auto mt-12 grid max-w-[1060px] gap-6 md:grid-cols-3 md:items-end">
          {top3.map((row, index) => {
            const isChampion = row.rank === 1;
            const gap = top3[0].exp_total - row.exp_total;
            const leadLabel = isChampion
              ? leaderLead > 0
                ? `+${leaderLead} EXP lead`
                : "Top score"
              : `${gap} EXP behind`;
            const stats = [
              `${row.merged_pr_count} PRs`,
              `${row.completed_task_count} tasks`,
              ...(row.streak > 0 ? [`${row.streak} wk streak`] : []),
            ];

            return (
              <Reveal
                key={row.roll_no}
                delay={index * 0.12}
                className={
                  isChampion ? "order-first md:order-2" : row.rank === 2 ? "md:order-1" : "md:order-3"
                }
              >
                  <Link
                    href={`/students/${row.roll_no}`}
                    className={`sticker-card sticker-lift group relative flex flex-col p-5 sm:p-7 md:min-h-[300px] ${
                      isChampion
                        ? "bg-butter md:-translate-y-3"
                        : row.rank === 2
                          ? "tilt-l bg-card"
                          : "tilt-r bg-card"
                    }`}
                  >
                    {isChampion && (
                      <span className="absolute -top-3.5 right-5 z-10 inline-flex rotate-3 items-center gap-1 whitespace-nowrap rounded-full border-[3px] border-ink bg-grape px-3 py-1 font-mono text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink shadow-[3px_3px_0_#1a1714]">
                        <span aria-hidden>👑</span>
                        <span>#1 Leader</span>
                      </span>
                    )}

                    <div className="flex items-start gap-3">
                      <span
                        className={`inline-flex shrink-0 ${
                          isChampion ? "rounded-full ring-[3px] ring-card animate-bob" : ""
                        }`}
                      >
                        <RankBadge rank={row.rank} size="lg" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-display text-xl font-extrabold">
                          {row.full_name}
                        </div>
                        <div className="font-mono text-xs text-ink-soft">{row.roll_no}</div>
                      </div>
                    </div>

                    <div className="my-5 border-t-[2.5px] border-ink/80" />

                    <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
                      <div>
                        <div className="font-display text-4xl font-extrabold leading-none text-ink sm:text-5xl">
                          {row.exp_total}
                        </div>
                        <div className="mt-1 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
                          EXP
                        </div>
                      </div>
                      <span
                        className={`mb-0.5 whitespace-nowrap rounded-full border-2 border-ink px-2.5 py-1 font-mono text-sm font-bold text-ink ${
                          isChampion ? "bg-card" : "bg-paper-deep"
                        }`}
                      >
                        {leadLabel}
                      </span>
                    </div>

                    <div className="mt-5 flex flex-wrap gap-2">
                      {stats.map((stat) => (
                        <span
                          key={stat}
                          className={`inline-flex items-center rounded-full border-2 border-ink px-2.5 py-1 font-mono text-sm font-bold text-ink ${
                            isChampion ? "bg-card" : "bg-paper-deep"
                          }`}
                        >
                          {stat}
                        </span>
                      ))}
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
              className="sticker-btn bg-card px-6 py-3 text-sm font-bold text-ink"
            >
              See the full leaderboard ({board.items.length} students) →
            </Link>
          </div>
        </Reveal>

        <Reveal delay={0.36}>
          <p className="mx-auto mt-5 max-w-[680px] text-center font-mono text-[11px] leading-relaxed text-ink-soft">
            {board.tie_break_rule}
          </p>
        </Reveal>
      </div>
    </section>
  );
}

function PodiumFallback() {
  return (
    <section className="border-y-[3px] border-ink bg-paper-deep">
      <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
        <CardSkeleton rows={3} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ rules */

function Rules() {
  return (
    <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
      <SectionHead
        eyebrow="Published rules"
        title="EXP & Option 1 streak rules"
        intro="Business rules are constraints, not conventions — a bug in application code still cannot award EXP twice for the same pull request."
      />
      <RuleDeck />
    </section>
  );
}

/* ------------------------------------------------------------ capabilities */

const CAPABILITIES: {
  vignette: VignetteKind;
  title: string;
  body: string;
  tint: string;
}[] = [
  {
    vignette: "pr",
    title: "GitHub PR verification",
    body: "Every EXP line traces to a merged pull request you can open on GitHub yourself.",
    tint: "bg-mint-tint",
  },
  {
    vignette: "tracker",
    title: "Weekly task tracker",
    body: "15 weeks × 118 tasks per student, split into pending and completed with deadline timeliness badges.",
    tint: "bg-sky-tint",
  },
  {
    vignette: "radar",
    title: "Invigilator radar",
    body: "Activity radar and a format-compliance cutoff surface stalls before they become failures.",
    tint: "bg-grape-tint",
  },
  {
    vignette: "reports",
    title: "Weekly reports & freeze",
    body: "Per-week standings, CSV export, deadline control and an immutable snapshot freeze.",
    tint: "bg-butter-tint",
  },
  {
    vignette: "queue",
    title: "Verification queue",
    body: "Ambiguous declarations land in a queue with evidence; admins resolve them with a reason, all audited.",
    tint: "bg-tomato-tint",
  },
  {
    vignette: "spotcheck",
    title: "Random spot-checks",
    body: "Sample merged PRs for a human code-quality read — pass or flag each one with notes.",
    tint: "bg-mint-tint",
  },
];

function Capabilities() {
  return (
    <section className="border-y-[3px] border-ink bg-paper-deep">
      <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
        <SectionHead
          eyebrow="Platform capabilities"
          title="Built for cohort operations"
          intro="Six surfaces, one ledger — everything an invigilator needs to run a sprint without spreadsheets."
          tone="sky"
        />

        <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((c, i) => (
            <Reveal key={c.title} delay={(i % 3) * 0.08}>
              <div
                className={`sticker-card sticker-lift h-full overflow-hidden bg-card ${
                  i % 2 === 0 ? "tilt-l" : "tilt-r"
                }`}
              >
                <CapabilityVignette kind={c.vignette} tint={c.tint} />
                <div className="p-5 sm:p-6">
                  <h3 className="font-display text-lg font-bold">{c.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">{c.body}</p>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------- CTA */

function Cta() {
  return (
    <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24">
      <Reveal>
        <div className="relative overflow-hidden rounded-[24px] border-[3px] border-ink bg-butter px-5 py-10 text-center shadow-hard-lg sm:rounded-[32px] sm:px-14 sm:py-14">
          <h2 className="relative font-display text-3xl font-extrabold tracking-tight sm:text-5xl">
            Track your sprint. Prove your work.
          </h2>
          <p className="relative mx-auto mt-4 max-w-xl text-base text-ink">
            Every rank on DOTSET is backed by a merged pull request you can open on
            GitHub and verify yourself.
          </p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-4">
            <Link
              href="/activity"
              className="sticker-btn bg-ink px-6 py-3 text-sm font-bold text-paper"
            >
              Browse GitHub activity
            </Link>
            <Link
              href="/leaderboard"
              className="sticker-btn bg-card px-6 py-3 text-sm font-bold text-ink"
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
      <Marquee />
      <HowItWorks />
      <Suspense fallback={<PodiumFallback />}>
        <Podium />
      </Suspense>
      <Rules />
      <Capabilities />
      <Cta />
    </>
  );
}
