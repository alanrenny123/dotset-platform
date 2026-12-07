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
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
      <div className="mb-10">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Leaderboard</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          Ranked by <strong className="text-foreground">EXP</strong> — earned when a
          pull request is merged into the official cohort repository, or as the
          audited pre-platform baseline for work verified in the cohort&apos;s
          manual tracker. Task completions and merged-PR counts are shown
          separately because they are different things.
        </p>
      </div>

      <Suspense fallback={<CardSkeleton rows={6} />}>
        <Board />
      </Suspense>
    </div>
  );
}
