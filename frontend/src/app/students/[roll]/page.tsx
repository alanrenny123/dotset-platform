import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { api, type StudentProfile } from "@/lib/api";
import { ExpActivityChart, PrHistoryList } from "@/components/Charts";
import ProgressBar from "@/components/ProgressBar";
import RankBadge from "@/components/RankBadge";
import CountUp from "@/components/CountUp";
import { CardSkeleton } from "@/components/Skeleton";
import WeeklyProgressGrid from "@/components/WeeklyProgressGrid";
import StreakBadge from "@/components/StreakBadge";

export const metadata: Metadata = { title: "Student profile" };

/** Candy fills cycled across unlocked-sticker badges. */
const STICKER_TONES = [
  "bg-butter",
  "bg-mint-tint",
  "bg-sky-tint",
  "bg-grape-tint",
  "bg-tomato-tint",
];

async function Profile({ paramsPromise }: { paramsPromise: Promise<{ roll: string }> }) {
  const { roll } = await paramsPromise;
  const rollNo = roll.toUpperCase();
  let profile: StudentProfile;
  try {
    profile = await api.student(rollNo);
  } catch {
    notFound();
  }

  const s = profile.student;
  const bannerClass = s.rank === 1 ? "bg-butter" : "bg-sky-tint";

  const stats = [
    { label: "EXP", value: s.exp_total, tone: "bg-butter-tint", tilt: "tilt-l" },
    { label: "Merged PRs", value: s.merged_pr_count, tone: "bg-mint-tint", tilt: "tilt-r" },
    {
      label: "Tasks completed",
      value: s.completed_task_count,
      tone: "bg-sky-tint",
      tilt: "tilt-l",
    },
    { label: "Remaining", value: profile.remaining_tasks, tone: "bg-tomato-tint", tilt: "tilt-r" },
  ];

  // Real-data achievements only — nothing is fabricated here.
  const stickers: string[] = [];
  if (s.rank !== null && s.rank <= 3) stickers.push("👑 Top 3");
  if (profile.streak >= 2) stickers.push(`🔥 ${profile.streak} Wk Streak`);
  if (s.merged_pr_count >= 10) stickers.push("⚡ 10+ Merged PRs");
  profile.week_progress
    .filter((w) => w.pending === 0)
    .forEach((w) => stickers.push(`✓ Week ${w.week_number} Complete`));

  return (
    <>
      {/* header card — clean candy band, no dot grid */}
      <div className="sticker-panel overflow-hidden bg-card">
        <div
          aria-hidden
          className={`h-24 border-b-[3px] border-ink sm:h-28 ${bannerClass}`}
        />
        <div className="relative -mt-14 px-4 pb-6 sm:-mt-16 sm:px-8">
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-5">
            <div className="flex min-w-0 items-end gap-3 sm:gap-4">
              <div className="flex h-20 w-20 shrink-0 rotate-[-3deg] items-center justify-center rounded-2xl border-[3px] border-ink bg-card font-display text-xl font-extrabold text-ink shadow-hard sm:h-24 sm:w-24 sm:text-2xl">
                {s.roll_no}
              </div>
              <div className="min-w-0 pb-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="break-words font-display text-2xl font-extrabold leading-[1.04] tracking-tight sm:text-4xl">
                    {s.full_name}
                  </h1>
                  {s.rank !== null && <RankBadge rank={s.rank} size="lg" />}
                  <StreakBadge streak={profile.streak} />
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-sm">
                  <span className="rounded-full border-2 border-ink bg-paper-deep px-2.5 py-0.5 font-mono text-xs font-bold text-ink">
                    {s.roll_no}
                  </span>
                  {s.github_username && (
                    <a
                      href={`https://github.com/${s.github_username}`}
                      target="_blank"
                      rel="noreferrer"
                      className="sticker-btn max-w-full truncate bg-card px-3 py-1 text-xs font-bold text-ink hover:text-tomato"
                    >
                      @{s.github_username} ↗
                    </a>
                  )}
                  {profile.mapping_confidence && (
                    <span className="rounded-full border-2 border-ink/25 bg-card px-2.5 py-0.5 text-[11px] font-semibold capitalize text-ink-soft">
                      mapping: {profile.mapping_confidence}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="pb-1 text-left sm:text-right">
              <div className="font-display text-5xl font-extrabold leading-none tracking-tight text-ink sm:text-6xl">
                <CountUp value={s.exp_total} />
              </div>
              <div className="mt-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-soft">
                Total EXP
              </div>
            </div>
          </div>

          {/* Unlocked stickers — derived from real profile data only. */}
          <div className="mt-7">
            <p className="eyebrow">Unlocked stickers</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {stickers.length === 0 ? (
                <span className="rounded-full border-2 border-dashed border-ink/25 bg-paper px-3 py-1 text-xs text-ink-soft">
                  No stickers unlocked yet — finish a full week to earn one.
                </span>
              ) : (
                stickers.map((label, i) => (
                  <span
                    key={`${label}-${i}`}
                    className={`inline-flex items-center gap-1.5 rounded-full border-[3px] border-ink px-3 py-1 font-mono text-xs font-bold text-ink shadow-[3px_3px_0_#1a1714] ${
                      STICKER_TONES[i % STICKER_TONES.length]
                    } ${i % 2 === 0 ? "tilt-l" : "tilt-r"}`}
                  >
                    {label}
                  </span>
                ))
              )}
            </div>
          </div>

          {/* stats — four candy sticker cards */}
          <div className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className={`sticker-card sticker-lift px-4 py-4 ${stat.tone} ${stat.tilt}`}
              >
                <div className="font-display text-2xl font-extrabold leading-none text-ink sm:text-3xl">
                  {stat.value}
                </div>
                <div className="mt-2 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>

          {/* Feature 4 — format-compliance pill (only when post-cutoff PRs exist) */}
          {profile.compliance_percent !== null && (
            <div className="mt-4 inline-flex flex-wrap items-center gap-2 rounded-full border-2 border-ink bg-card px-3.5 py-1.5 text-xs shadow-[2px_2px_0_#1a1714]">
              <span className="font-mono font-semibold uppercase tracking-[0.08em] text-ink-soft">
                Format compliance
              </span>
              <span
                className={`font-mono font-bold ${
                  profile.compliance_percent === 100 ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {profile.compliance_percent}%
              </span>
              <span className="text-ink-soft">
                {profile.compliant_prs} compliant · {profile.non_compliant_prs} non-compliant
              </span>
            </div>
          )}

          {/* progress */}
          <div className="mt-6">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-ink-soft">Curriculum progress</span>
              <span className="font-mono font-bold text-ink">{profile.progress_percent}%</span>
            </div>
            <ProgressBar percent={profile.progress_percent} height="h-2.5" />
          </div>
        </div>
      </div>

      {/* charts + history */}
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="sticker-card min-w-0 bg-card p-5 sm:p-6">
          <ExpActivityChart prs={profile.recent_prs} expTotal={s.exp_total} />
        </section>

        <section className="sticker-card min-w-0 bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">
              Pull request history
            </h2>
            <span className="rounded-full border-2 border-ink bg-paper-deep px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-soft">
              {profile.recent_prs.length} total
            </span>
          </div>
          <div className="mt-4 max-h-[420px] overflow-y-auto pr-1">
            <PrHistoryList prs={profile.recent_prs} />
          </div>
        </section>
      </div>

      {/* per-week done vs pending — interactive client component */}
      {profile.week_progress.length === 0 ? (
        <section className="sticker-card mt-8 bg-card p-5 sm:p-6">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">
            Weekly task status
          </h2>
          <p className="mt-4 text-sm text-ink-soft">No curriculum weeks loaded yet.</p>
        </section>
      ) : (
        <WeeklyProgressGrid
          weeks={profile.week_progress}
          totalCompleted={profile.student.completed_task_count}
          totalPending={profile.remaining_tasks}
          streak={profile.streak}
        />
      )}

      {/* completed tasks */}
      <section className="sticker-card mt-8 bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">
            Verified task completions
          </h2>
          <span className="rounded-full border-2 border-ink bg-paper-deep px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-soft">
            {profile.completed_task_ids.length} tasks
          </span>
        </div>
        {profile.completed_task_ids.length === 0 ? (
          <p className="mt-4 text-sm text-ink-soft">
            No verified completions yet — tasks are credited when a merged pull
            request declares them.
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            {profile.completed_task_ids.map((id) => (
              <span
                key={id}
                className="rounded-lg border-2 border-ink/20 bg-mint-tint px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300"
              >
                ✓ {id}
              </span>
            ))}
          </div>
        )}
      </section>

      <div className="mt-9 text-center">
        <Link
          href="/leaderboard"
          className="sticker-btn inline-flex bg-card px-5 py-2.5 text-sm font-bold text-ink"
        >
          ← Back to leaderboard
        </Link>
      </div>
    </>
  );
}

export default function StudentPage(props: PageProps<"/students/[roll]">) {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6 sm:py-16">
      <Suspense fallback={<CardSkeleton rows={5} />}>
        <Profile paramsPromise={props.params} />
      </Suspense>
    </div>
  );
}
