import Link from "next/link";

/** Stale-for-a-year is fine for a copyright line; keeps prerender deterministic. */
async function getYear() {
  "use cache";
  return new Date().getFullYear();
}

export default async function Footer() {
  const year = await getYear();
  return (
    <footer className="border-t border-edge bg-surface/40">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
        <div>
          <div className="flex items-center gap-2 font-semibold">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 text-xs font-bold text-white">
              D
            </span>
            DOT<span className="gradient-text">SET</span>
          </div>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted">
            Cohort operations platform with GitHub-based contribution verification.
            Built for Dotset&apos;s engineering cohorts.
          </p>
        </div>

        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">
            Platform
          </h3>
          <ul className="mt-3 space-y-2 text-sm">
            <li><Link href="/leaderboard" className="text-muted transition hover:text-foreground">Leaderboard</Link></li>
            <li><Link href="/curriculum" className="text-muted transition hover:text-foreground">Curriculum</Link></li>
            <li><Link href="/activity" className="text-muted transition hover:text-foreground">GitHub activity</Link></li>
            <li><Link href="/login" className="text-muted transition hover:text-foreground">Admin console</Link></li>
          </ul>
        </div>

        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">
            Verification rules
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li>1 merged pull request = 4 EXP</li>
            <li>Closed without merge = 0 EXP</li>
            <li>Task credit earned at most once</li>
            <li>Unknown work is queued, never guessed</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-edge px-4 py-4 text-center text-xs text-muted sm:px-6">
        © {year} Dotset · Data Engineering Sprint 1 · Public GitHub
        data only
      </div>
    </footer>
  );
}
