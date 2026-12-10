import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { api, type ActivityResponse } from "@/lib/api";
import { CardSkeleton } from "@/components/Skeleton";
import { PrHistoryList } from "@/components/Charts";

export const metadata: Metadata = {
  title: "GitHub activity",
  description: "Every pull request in the official cohort repository, verified live.",
};

const STATUSES = [
  { key: "", label: "All" },
  { key: "merged", label: "Merged" },
  { key: "open", label: "Open" },
  { key: "closed_unmerged", label: "Closed, not merged" },
];

async function Feed({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParamsPromise;
  const status = typeof sp.status === "string" ? sp.status : undefined;
  const pageRaw = typeof sp.page === "string" ? Number(sp.page) : 1;
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;

  const data: ActivityResponse = await api.activity({ status, page });
  const pageCount = Math.max(1, Math.ceil(data.total / 50));

  function href(nextStatus: string, nextPage: number) {
    const q = new URLSearchParams();
    if (nextStatus) q.set("status", nextStatus);
    if (nextPage > 1) q.set("page", String(nextPage));
    const qs = q.toString();
    return `/activity${qs ? `?${qs}` : ""}`;
  }

  return (
    <>
      {/* counts */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Merged", value: data.counts.merged, tone: "text-emerald-400" },
          { label: "Open", value: data.counts.open, tone: "text-sky-400" },
          { label: "Closed, not merged", value: data.counts.closed_unmerged, tone: "text-rose-400" },
          { label: "Total PRs", value: data.counts.total, tone: "text-foreground" },
        ].map((c) => (
          <div
            key={c.label}
            className="rounded-2xl border-2 border-ink bg-card px-3 py-3.5 shadow-[3px_3px_0_#1a1714] sm:px-4"
          >
            <div className={`text-2xl font-display font-extrabold ${c.tone}`}>{c.value}</div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
              {c.label}
            </div>
          </div>
        ))}
      </div>

      {/* filters */}
      <div className="mb-6 flex flex-wrap gap-2">
        {STATUSES.map((s) => {
          const active = (status ?? "") === s.key;
          return (
            <Link
              key={s.key}
              href={href(s.key, 1)}
              className={`sticker-btn px-4 py-2.5 text-sm font-semibold transition ${
                active
                  ? "bg-tomato text-ink"
                  : "bg-card text-ink-soft"
              }`}
            >
              {s.label}
            </Link>
          );
        })}
      </div>

      <p className="mb-4 text-xs text-muted">
        Showing {data.items.length} of {data.total} pull requests
      </p>

      <PrHistoryList prs={data.items} />

      {/* pagination */}
      {pageCount > 1 && (
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          {page > 1 && (
            <Link
              href={href(status ?? "", page - 1)}
              className="rounded-lg border-2 border-ink bg-card px-4 py-2 text-sm text-muted hover:text-foreground"
            >
              ← Previous
            </Link>
          )}
          <span className="text-sm text-muted">
            Page {page} of {pageCount}
          </span>
          {page < pageCount && (
            <Link
              href={href(status ?? "", page + 1)}
              className="rounded-lg border-2 border-ink bg-card px-4 py-2 text-sm text-muted hover:text-foreground"
            >
              Next →
            </Link>
          )}
        </div>
      )}
    </>
  );
}

export default function ActivityPage(props: PageProps<"/activity">) {
  return (
    <div className="mx-auto max-w-5xl px-4 py-14 sm:px-6">
      <div className="mb-9">
        <p className="eyebrow">GitHub activity</p>
        <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight sm:text-5xl">
          GitHub activity
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          Every pull request in{" "}
          <a
            href="https://github.com/StartwithDot/DATA_ENGINEERING_SPRINT-1"
            target="_blank"
            rel="noreferrer"
            className="text-indigo-400 hover:text-indigo-300"
          >
            StartwithDot/DATA_ENGINEERING_SPRINT-1 ↗
          </a>{" "}
          — the same records DOTSET uses to award EXP. Closed-but-unmerged pull
          requests earn nothing, and it shows.
        </p>
      </div>

      <Suspense fallback={<CardSkeleton rows={6} />}>
        <Feed searchParamsPromise={props.searchParams} />
      </Suspense>
    </div>
  );
}
