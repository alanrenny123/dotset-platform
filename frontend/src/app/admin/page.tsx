"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { browserFetch, type CurrentUser } from "@/lib/api";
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
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Operations console
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            Signed in as <strong className="text-foreground">{user.email}</strong> ·{" "}
            <span className="capitalize">{user.role}</span>
          </p>
        </div>
        <button
          onClick={logout}
          className="rounded-lg border border-edge bg-surface px-4 py-2 text-sm text-muted transition hover:border-rose-500/40 hover:text-rose-300"
        >
          Sign out
        </button>
      </div>

      <nav className="mt-7 flex flex-wrap gap-1.5 border-b border-edge pb-px">
        {visibleTabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`relative px-4 py-2.5 text-sm font-medium transition ${
              tab === t.key ? "text-foreground" : "text-muted hover:text-foreground"
            }`}
          >
            {t.label}
            {tab === t.key && (
              <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400" />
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
