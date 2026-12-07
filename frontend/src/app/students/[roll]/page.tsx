import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { api, type StudentProfile } from "@/lib/api";
import { ExpChart, PrHistoryList } from "@/components/Charts";
import ProgressBar from "@/components/ProgressBar";
import RankBadge from "@/components/RankBadge";
import CountUp from "@/components/CountUp";
import { CardSkeleton } from "@/components/Skeleton";
import WeeklyProgressGrid from "@/components/WeeklyProgressGrid";
import StreakBadge from "@/components/StreakBadge";

export const metadata: Metadata = { title: "Student profile" };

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

  const stats = [
    { label: "EXP", value: s.exp_total },
    { label: "Merged PRs", value: s.merged_pr_count },
    { label: "Tasks completed", value: s.completed_task_count },
    { label: "Remaining", value: profile.remaining_tasks },
  ];

  return (
    <>
      {/* header card */}
      <div className="glass overflow-hidden rounded-3xl">
        <div className="relative h-28 bg-gradient-to-r from-indigo-600/40 via-violet-600/25 to-cyan-500/30">
          <div className="grid-bg absolute inset-0 opacity-60" />
        </div>
        <div className="-mt-12 px-6 pb-6 sm:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-end gap-4">
              <div className="flex h-24 w-24 items-center justify-center rounded-2xl border border-edge bg-surface-2 text-2xl font-black text-indigo-300 shadow-xl">
                {s.roll_no}
              </div>
              <div className="pb-1">
                <div className="flex items-center gap-3">
                  <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
                    {s.full_name}
                  </h1>
                  {s.rank !== null && <RankBadge rank={s.rank} />}
                  <StreakBadge streak={profile.streak} />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-sm text-muted">
                  <span className="font-mono">{s.roll_no}</span>
                  {s.github_username && (
                    <a
                      href={`https://github.com/${s.github_username}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
                    >
                      @{s.github_username} ↗
                    </a>
                  )}
                  {profile.mapping_confidence && (
                    <span className="rounded-full border border-edge px-2 py-0.5 text-[11px] capitalize">
                      mapping: {profile.mapping_confidence}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="pb-1 text-right">
              <div className="text-4xl font-bold gradient-text">
                <CountUp value={s.exp_total} />
              </div>
              <div className="text-xs uppercase tracking-widest text-muted">Total EXP</div>
            </div>
          </div>

          {/* stats */}
          <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-xl border border-edge bg-surface/60 px-4 py-3.5">
                <div className="text-xl font-bold">{stat.value}</div>
                <div className="text-[11px] uppercase tracking-wider text-muted">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>

          {/* Feature 4 — format-compliance pill (only when post-cutoff PRs exist) */}
          {profile.compliance_percent !== null && (
            <div className="mt-3 inline-flex flex-wrap items-center gap-2 rounded-full border border-edge bg-surface/60 px-3.5 py-1.5 text-xs">
              <span className="uppercase tracking-wider text-muted">Format compliance</span>
              <span
                className={`font-mono font-semibold ${
                  profile.compliance_percent === 100 ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {profile.compliance_percent}%
              </span>
              <span className="text-muted">
                {profile.compliant_prs} compliant · {profile.non_compliant_prs} non-compliant
              </span>
            </div>
          )}

          {/* progress */}
          <div className="mt-6">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-muted">Curriculum progress</span>
              <span className="font-mono text-foreground">
                {profile.progress_percent}%
              </span>
            </div>
            <ProgressBar percent={profile.progress_percent} height="h-2.5" />
          </div>
        </div>
      </div>

      {/* charts + history */}
      <div className="mt-8 grid gap-6 lg:grid-cols-5">
        <section className="rounded-2xl border border-edge bg-surface/50 p-6 lg:col-span-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">
            Weekly EXP growth
          </h2>
          <div className="mt-4">
            <ExpChart data={profile.weekly_exp} />
          </div>
        </section>

        <section className="rounded-2xl border border-edge bg-surface/50 p-6 lg:col-span-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">
              Pull request history
            </h2>
            <span className="text-xs text-muted">{profile.recent_prs.length} total</span>
          </div>
          <div className="mt-4 max-h-[420px] overflow-y-auto pr-1">
            <PrHistoryList prs={profile.recent_prs} />
          </div>
        </section>
      </div>

      {/* per-week done vs pending — interactive client component */}
      {profile.week_progress.length === 0 ? (
        <section className="mt-8 rounded-2xl border border-edge bg-surface/50 p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">
            Weekly task status
          </h2>
          <p className="mt-4 text-sm text-muted">No curriculum weeks loaded yet.</p>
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
      <section className="mt-8 rounded-2xl border border-edge bg-surface/50 p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted">
            Verified task completions
          </h2>
          <span className="text-xs text-muted">
            {profile.completed_task_ids.length} tasks
          </span>
        </div>
        {profile.completed_task_ids.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            No verified completions yet — tasks are credited when a merged pull
            request declares them.
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            {profile.completed_task_ids.map((id) => (
              <span
                key={id}
                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs text-emerald-300"
              >
                ✓ {id}
              </span>
            ))}
          </div>
        )}
      </section>

      <div className="mt-8 text-center">
        <Link
          href="/leaderboard"
          className="text-sm font-semibold text-indigo-400 hover:text-indigo-300"
        >
          ← Back to leaderboard
        </Link>
      </div>
    </>
  );
}

export default function StudentPage(props: PageProps<"/students/[roll]">) {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <Suspense fallback={<CardSkeleton rows={5} />}>
        <Profile paramsPromise={props.params} />
      </Suspense>
    </div>
  );
}
