/** Rank medal: butter gold, sky silver, mint bronze — sticker style. */
export default function RankBadge({ rank, size = "md" }: { rank: number; size?: "sm" | "md" | "lg" }) {
  const palette =
    rank === 1
      ? "bg-butter text-ink"
      : rank === 2
        ? "bg-sky-300 text-ink"
        : rank === 3
          ? "bg-mint text-ink"
          : "bg-paper-deep text-ink-soft";

  const dims =
    size === "lg"
      ? "h-12 w-12 text-lg"
      : size === "sm"
        ? "h-7 w-7 text-xs"
        : "h-9 w-9 text-sm";

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full border-2 border-ink font-display font-extrabold shadow-[2px_2px_0_#1a1714] ${dims} ${palette}`}
    >
      {rank}
    </span>
  );
}
