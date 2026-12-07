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
    <header className="sticky top-0 z-50 border-b border-edge/70 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="group flex items-center gap-2.5" onClick={() => setOpen(false)}>
          <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400 font-bold text-white shadow-[0_0_24px_rgba(99,102,241,0.45)]">
            D
            <span className="absolute inset-0 rounded-xl bg-indigo-400/30 blur-md transition group-hover:bg-indigo-400/50" />
          </span>
          <span className="text-lg font-semibold tracking-tight">
            DOT<span className="gradient-text">SET</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="nav-link relative rounded-lg px-3.5 py-2 text-sm text-muted transition hover:text-foreground"
            >
              <span className="relative">{link.label}</span>
              <ActiveMarker href={link.href} />
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            href="/login"
            className="hidden rounded-lg border border-edge bg-surface px-4 py-2 text-sm text-muted transition hover:border-indigo-500/50 hover:text-foreground sm:block"
          >
            Admin
          </Link>
          <button
            aria-label="Toggle menu"
            onClick={() => setOpen((v) => !v)}
            className="rounded-lg border border-edge p-2 text-muted md:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>

      {open && (
        <nav className="border-t border-edge bg-background/95 px-4 py-3 md:hidden">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              className="nav-link nav-link--boxed relative block rounded-lg px-3 py-2.5 text-sm text-muted transition"
            >
              <span className="relative">{link.label}</span>
              <ActiveMarker href={link.href} />
            </Link>
          ))}
          <Link
            href="/login"
            onClick={() => setOpen(false)}
            className="mt-1 block rounded-lg px-3 py-2.5 text-sm text-muted"
          >
            Admin login
          </Link>
        </nav>
      )}
    </header>
  );
}
