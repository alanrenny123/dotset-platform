/** Animated progress bar (task completion). */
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
    <div className={`relative w-full overflow-hidden rounded-full bg-surface-2 ${height} ${className}`}>
      <div
        className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-violet-400 to-cyan-400 transition-[width] duration-700 ease-out"
        style={{ width: `${safe}%` }}
      />
    </div>
  );
}
