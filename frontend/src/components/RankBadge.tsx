/** Rank medal: gold / silver / bronze for the podium, neutral afterwards. */
export default function RankBadge({ rank, size = "md" }: { rank: number; size?: "sm" | "md" | "lg" }) {
  const palette =
    rank === 1
      ? "from-yellow-300 to-amber-500 text-amber-950 shadow-[0_0_18px_rgba(251,191,36,0.5)]"
      : rank === 2
        ? "from-slate-200 to-slate-400 text-slate-900 shadow-[0_0_14px_rgba(203,213,225,0.35)]"
        : rank === 3
          ? "from-orange-300 to-orange-600 text-orange-950 shadow-[0_0_14px_rgba(217,119,6,0.4)]"
          : "from-surface-2 to-surface text-muted border border-edge";

  const dims =
    size === "lg"
      ? "h-12 w-12 text-lg"
      : size === "sm"
        ? "h-7 w-7 text-xs"
        : "h-9 w-9 text-sm";

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full bg-gradient-to-br font-bold ${dims} ${palette}`}
    >
      {rank}
    </span>
  );
}
