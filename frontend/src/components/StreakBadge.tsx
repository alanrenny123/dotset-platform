/**
 * Guild streak badge — `🔥 2 wk streak` when the student has a live streak,
 * a quiet muted marker when they do not.
 *
 * The value comes from the backend (`_streak_map`): consecutive completed
 * weeks counted backwards from the cohort's current active week, stopping at
 * the first incomplete week. This component only renders it; it never derives
 * the number itself.
 */

type Props = {
  streak: number;
  /** `sm` fits inline in table rows; `md` for profile/grid headers. */
  size?: "sm" | "md";
};

export default function StreakBadge({ streak, size = "md" }: Props) {
  const active = streak > 0;

  const sizing =
    size === "sm"
      ? "px-2 py-0.5 text-[10px]"
      : "px-3 py-1 text-xs";

  if (!active) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border-2 border-ink/25 bg-paper-deep font-medium text-ink-soft ${sizing}`}
        title="No active streak — counted back from the current week; the run stops at the first incomplete week"
      >
        <span aria-hidden="true" className="opacity-50">
          ○
        </span>
        <span className="font-mono">0</span>
        <span>wk streak</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border-2 border-ink bg-butter font-semibold text-ink shadow-[1.5px_1.5px_0_#1a1714] ${sizing}`}
      title={`${streak} consecutive completed week(s) back from the current week`}
    >
      <span aria-hidden="true">🔥</span>
      <span className="font-mono">{streak}</span>
      <span>wk streak</span>
    </span>
  );
}
