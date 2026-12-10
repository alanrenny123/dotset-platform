"use client";

import Link from "next/link";
import { useState } from "react";
import ActiveMarker from "./ActiveMarker";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/curriculum", label: "Curriculum" },
  { href: "/activity", label: "Activity" },
];

/**
 * No `usePathname()` here: on dynamic routes Next 16 requires URL hooks to
 * live inside `<Suspense>`, so active-state detection is pushed down to the
 * per-link `ActiveMarker` leaf (see that component).
 */
export default function Navbar() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 border-b-[3px] border-ink bg-paper">
      <div className="mx-auto flex h-[72px] max-w-[1200px] items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="group flex min-w-0 items-center gap-2 sm:gap-3"
          onClick={() => setOpen(false)}
        >
          <span className="flex h-8 w-8 shrink-0 rotate-[-8deg] items-center justify-center rounded-lg border-[3px] border-ink bg-tomato font-display text-base font-extrabold text-ink shadow-[3px_3px_0_#1a1714] transition-transform duration-300 group-hover:rotate-[6deg] sm:h-[34px] sm:w-[34px] sm:text-lg">
            D
          </span>
          <span className="truncate font-display text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
            DOTSET
          </span>
        </Link>

        <nav className="hidden items-center gap-6 md:flex lg:gap-8">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="nav-link relative py-2 text-[15px] font-semibold text-ink-soft transition hover:text-ink"
            >
              <span className="relative z-10">{link.label}</span>
              <ActiveMarker href={link.href} />
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            href="/login"
            className="sticker-btn hidden bg-tomato px-5 py-2 text-sm font-bold text-ink sm:block"
          >
            Admin
          </Link>
          <button
            aria-label="Toggle menu"
            onClick={() => setOpen((v) => !v)}
            className="sticker-btn flex h-11 w-11 items-center justify-center rounded-lg bg-card p-0 text-ink md:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25">
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>

      {open && (
        <nav className="border-t-[3px] border-ink bg-paper px-4 py-3 md:hidden">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              className="nav-link nav-link--boxed relative block rounded-lg px-3 py-3 text-sm font-semibold text-ink-soft transition"
            >
              <span className="relative z-10">{link.label}</span>
              <ActiveMarker href={link.href} />
            </Link>
          ))}
          <Link
            href="/login"
            onClick={() => setOpen(false)}
            className="mt-1 block rounded-lg px-3 py-3 text-sm font-semibold text-ink-soft"
          >
            Admin login
          </Link>
        </nav>
      )}
    </header>
  );
}
