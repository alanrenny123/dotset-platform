"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { browserFetch, type CurrentUser, type PlatformSummary } from "@/lib/api";
import SyncPanel from "@/components/admin/SyncPanel";
import VerificationPanel from "@/components/admin/VerificationPanel";
import StudentsPanel from "@/components/admin/StudentsPanel";
import LeadersPanel from "@/components/admin/LeadersPanel";
import ReportsPanel from "@/components/admin/ReportsPanel";
import AuditPanel from "@/components/admin/AuditPanel";

const TABS = [
  { key: "sync", label: "Sync & status", admin: true },
  { key: "verification", label: "Verification queue", admin: true },
  { key: "students", label: "Students & mapping", admin: true },
  { key: "leaders", label: "Weekly leaders", admin: true },
  { key: "reports", label: "Reports", admin: false }, // leads allowed
  { key: "audit", label: "Audit log", admin: true },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export default function AdminPage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<TabKey>("sync");
  const [pendingVerifications, setPendingVerifications] = useState(0);

  useEffect(() => {
    browserFetch<CurrentUser>("/api/auth/me")
      .then((u) => {
        if (u.role !== "admin" && u.role !== "lead") {
          router.replace("/login");
          return;
        }
        setUser(u);
      })
      .catch(() => router.replace("/login"))
      .finally(() => setChecking(false));
  }, [router]);

  // Lightweight queue badge — surfaced on the Verification queue tab.
  useEffect(() => {
    browserFetch<PlatformSummary>("/api/summary")
      .then((s) => setPendingVerifications(s.open_verification_items))
      .catch(() => {});
  }, []);

  async function logout() {
    await browserFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/");
    router.refresh();
  }

  if (checking) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div className="skeleton h-10 w-64" />
        <div className="skeleton mt-6 h-72 w-full" />
      </div>
    );
  }

  if (!user) return null;

  const visibleTabs = TABS.filter((t) => user.role === "admin" || !t.admin);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Admin console</p>
          <h1 className="mt-2 font-display text-3xl font-extrabold leading-[1.04] tracking-tight sm:text-5xl">
            Operations console
          </h1>
          <p className="mt-1.5 text-sm text-ink-soft">
            Signed in as <strong className="text-ink">{user.email}</strong> ·{" "}
            <span className="capitalize">{user.role}</span>
          </p>
        </div>
        <button
          onClick={logout}
          className="sticker-btn shrink-0 bg-card px-4 py-2.5 text-sm font-bold text-ink"
        >
          Sign out
        </button>
      </div>

      <nav className="mt-7 flex gap-1.5 overflow-x-auto whitespace-nowrap border-b-[3px] border-ink pb-px">
        {visibleTabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`relative shrink-0 px-4 py-2.5 text-sm font-semibold transition ${
              tab === t.key ? "text-ink" : "text-ink-soft hover:text-ink"
            }`}
          >
            {t.label}
            {t.key === "verification" && pendingVerifications > 0 && (
              <span className="ml-1.5 inline-flex items-center rounded-full border-2 border-ink bg-butter px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-ink">
                {pendingVerifications}
              </span>
            )}
            {tab === t.key && (
              <span className="absolute inset-x-2 -bottom-px h-1 rounded-full bg-butter" />
            )}
          </button>
        ))}
      </nav>

      <div className="mt-8">
        {tab === "sync" && <SyncPanel />}
        {tab === "verification" && <VerificationPanel />}
        {tab === "students" && <StudentsPanel />}
        {tab === "leaders" && <LeadersPanel />}
        {tab === "reports" && <ReportsPanel />}
        {tab === "audit" && <AuditPanel />}
      </div>
    </div>
  );
}
