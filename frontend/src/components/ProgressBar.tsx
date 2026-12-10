/** Animated progress bar (task completion) — candy gradient on paper track. */
export default function ProgressBar({
  percent,
  className = "",
  height = "h-2",
}: {
  percent: number;
  className?: string;
  height?: string;
}) {
  const safe = Math.max(0, Math.min(100, percent));
  return (
    <div
      className={`relative w-full overflow-hidden rounded-full border border-ink/15 bg-paper-deep ${height} ${className}`}
    >
      <div
        className="h-full rounded-full bg-gradient-to-r from-tomato via-butter to-mint transition-[width] duration-700 ease-out"
        style={{ width: `${safe}%` }}
      />
    </div>
  );
}
