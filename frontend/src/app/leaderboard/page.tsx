import type { Metadata } from "next";
import { Suspense } from "react";
import { api } from "@/lib/api";
import LeaderboardTable from "@/components/LeaderboardTable";
import { CardSkeleton } from "@/components/Skeleton";

export const metadata: Metadata = {
  title: "Leaderboard",
  description:
    "Ranked by verified EXP — every point traceable to a merged pull request or the audited pre-platform baseline.",
};

async function Board() {
  const data = await api.leaderboard("overall");
  return <LeaderboardTable initial={data} />;
}

export default function LeaderboardPage() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 sm:py-16">
      <div className="mb-10">
        <p className="eyebrow">Standings</p>
        <h1 className="mt-3 font-display text-4xl font-extrabold leading-[1.04] tracking-tight sm:text-6xl">
          Leaderboard
        </h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-ink-soft">
          Ranked by <strong className="text-ink">EXP</strong> — earned when a pull
          request is merged into the official cohort repository, or as the audited
          pre-platform baseline for work verified in the cohort&apos;s manual
          tracker. Task completions and merged-PR counts are shown separately
          because they are different things.
        </p>
      </div>

      <Suspense fallback={<CardSkeleton rows={6} />}>
        <Board />
      </Suspense>
    </div>
  );
}
