"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { browserFetch, type CurrentUser } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await browserFetch<CurrentUser>("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      router.push("/admin");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative flex min-h-[70vh] items-center justify-center overflow-hidden px-4 py-16">
      <div className="grid-bg pointer-events-none absolute inset-0" />

      <div className="glass relative w-full max-w-md p-8">
        <div className="mb-7 text-center">
          <span className="mx-auto flex h-14 w-14 rotate-[-8deg] items-center justify-center rounded-xl border-[3px] border-ink bg-tomato font-display text-xl font-extrabold text-ink shadow-[4px_4px_0_#1a1714]">
            D
          </span>
          <h1 className="mt-5 font-display text-xl font-extrabold">Administrator sign in</h1>
          <p className="mt-1.5 text-sm text-ink-soft">
            Review leads and core admins only
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="mb-1.5 block font-mono text-[13px] font-medium uppercase tracking-[0.08em] text-ink-soft">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-full border-[3px] border-ink bg-card px-4 py-3 text-sm text-ink outline-none transition focus:bg-butter-tint"
              placeholder="admin@dotset.local"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block font-mono text-[13px] font-medium uppercase tracking-[0.08em] text-ink-soft">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-full border-[3px] border-ink bg-card px-4 py-3 text-sm text-ink outline-none transition focus:bg-butter-tint"
              placeholder="••••••••••••"
            />
          </div>

          {error && (
            <div className="rounded-2xl border-2 border-ink bg-rose-500/15 px-4 py-3 text-sm font-medium text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="sticker-btn w-full bg-tomato px-4 py-3 text-sm font-bold text-ink"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="mt-6 text-center text-xs leading-relaxed text-ink-soft">
          Sessions are server-side and revocable. Students do not need an account —
          all cohort data is public.
        </p>
      </div>
    </div>
  );
}
