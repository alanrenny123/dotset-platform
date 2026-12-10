import Link from "next/link";

/** Stale-for-a-year is fine for a copyright line; keeps prerender deterministic. */
async function getYear() {
  "use cache";
  return new Date().getFullYear();
}

/** Static letter-block wordmark (no physics — decorative only). */
const WORD = "DOTSET".split("");
const BLOCK_TINTS = ["bg-tomato", "bg-butter", "bg-mint", "bg-sky-tint", "bg-grape", "bg-tomato"];

export default async function Footer() {
  const year = await getYear();
  return (
    <footer className="border-t-[3px] border-butter bg-ink text-paper">
      <div className="mx-auto grid max-w-[1200px] gap-10 px-4 pb-10 pt-16 sm:px-6 md:grid-cols-3">
        <div>
          <div className="flex items-center gap-1.5" aria-label="DOTSET">
            {WORD.map((ch, i) => (
              <span
                key={i}
                className={`flex h-11 w-10 items-center justify-center rounded-[10px] border-2 border-ink font-display text-lg font-extrabold text-ink shadow-[3px_3px_0_rgba(251,201,60,0.35)] ${
                  i % 2 ? "rotate-[3deg]" : "rotate-[-4deg]"
                } ${BLOCK_TINTS[i]}`}
                aria-hidden
              >
                {ch}
              </span>
            ))}
          </div>
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-paper/75">
            Cohort operations platform with GitHub-based contribution verification.
            Built for Dotset&apos;s engineering cohorts.
          </p>
        </div>

        <div>
          <h3 className="font-mono text-[13px] font-medium uppercase tracking-[0.08em] text-butter">
            Platform
          </h3>
          <ul className="mt-4 space-y-2.5 text-sm">
            <li>
              <Link href="/leaderboard" className="text-paper/80 transition hover:text-paper">
                Leaderboard
              </Link>
            </li>
            <li>
              <Link href="/curriculum" className="text-paper/80 transition hover:text-paper">
                Curriculum
              </Link>
            </li>
            <li>
              <Link href="/activity" className="text-paper/80 transition hover:text-paper">
                GitHub activity
              </Link>
            </li>
            <li>
              <Link href="/login" className="text-paper/80 transition hover:text-paper">
                Admin console
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h3 className="font-mono text-[13px] font-medium uppercase tracking-[0.08em] text-butter">
            Verification rules
          </h3>
          <ul className="mt-4 space-y-2.5 text-sm text-paper/75">
            <li>1 merged pull request = 4 EXP</li>
            <li>Closed without merge = 0 EXP</li>
            <li>Task credit earned at most once</li>
            <li>Unknown work is queued, never guessed</li>
          </ul>
        </div>
      </div>

      <div className="border-t border-paper/15 px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-2 text-xs text-paper/60">
          <span>
            © {year} Dotset · Data Engineering Sprint 1 · Public GitHub data only
          </span>
          <a
            href="https://vibefather.ai/templates/physics-playground-landing-page"
            target="_blank"
            rel="noreferrer"
            className="transition hover:text-paper"
          >
            Physics Playground template by VibeFather ↗
          </a>
        </div>
      </div>
    </footer>
  );
}
