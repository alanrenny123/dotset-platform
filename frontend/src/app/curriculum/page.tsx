import type { Metadata } from "next";
import { Suspense } from "react";
import { api, type CurriculumResponse } from "@/lib/api";
import ProgressBar from "@/components/ProgressBar";
import { CardSkeleton } from "@/components/Skeleton";

export const metadata: Metadata = {
  title: "Curriculum",
  description: "15 weeks · 44 groups · 118 verified tasks from the official repository.",
};

async function Curriculum({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParamsPromise;
  const student = typeof sp.student === "string" ? sp.student : undefined;
  const data: CurriculumResponse = await api.curriculum(undefined, student);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {data.weeks.length} weeks shown · {data.total_tasks} tasks in the cohort
          curriculum
        </p>
        {student && (
          <span className="rounded-full border-2 border-ink bg-tomato-tint px-3 py-1 text-xs font-semibold text-ink">
            Showing completion for {student.toUpperCase()}
          </span>
        )}
      </div>

      {data.weeks.map((week) => (
        <section
          key={week.week_number}
          className="sticker-card overflow-hidden bg-card"
        >
          <header className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-ink bg-paper-deep px-4 py-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-sm font-bold text-ink shadow-[2px_2px_0_#1a1714]">
                {week.week_number}
              </span>
              <div className="min-w-0">
                <h2 className="font-semibold">Week {week.week_number}</h2>
                <p className="truncate text-xs text-muted" title={week.title}>
                  {week.title}
                </p>
              </div>
            </div>
            {student && (
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-muted">
                  {week.completed_count}/{week.total_count}
                </span>
                <div className="w-28">
                  <ProgressBar
                    percent={
                      week.total_count
                        ? (week.completed_count / week.total_count) * 100
                        : 0
                    }
                    height="h-1.5"
                  />
                </div>
              </div>
            )}
          </header>

          <div className="grid gap-px bg-rule sm:grid-cols-2 lg:grid-cols-3">
            {week.groups.map((group) => (
              <div key={group.name} className="bg-card p-4 sm:p-5">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">{group.name}</h3>
                  {group.is_milestone && (
                    <span className="rounded-full border-2 border-ink bg-butter px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">
                      milestone
                    </span>
                  )}
                </div>
                <ul className="mt-3 space-y-2">
                  {group.tasks.map((task) => (
                    <li key={task.task_id} className="flex items-start gap-2 text-sm">
                      <span
                        className={`mt-0.5 font-mono text-xs ${
                          task.completed ? "text-emerald-400" : "text-muted"
                        }`}
                      >
                        {task.completed ? "✓" : task.task_id}
                      </span>
                      <span
                        className={
                          task.completed ? "text-foreground" : "text-muted"
                        }
                        title={task.description ?? ""}
                      >
                        {task.name}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export default function CurriculumPage(props: PageProps<"/curriculum">) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
      <div className="mb-9">
        <p className="eyebrow">Curriculum</p>
        <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight sm:text-5xl">
          Curriculum
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          Extracted verbatim from the official repository —{" "}
          <strong className="text-foreground">15 weeks, 44 groups, 118 tasks</strong>.
          Task IDs like <code className="font-mono text-indigo-300">G0.1</code> are the
          same identifiers students declare in their pull requests.
        </p>
      </div>

      <Suspense fallback={<CardSkeleton rows={6} />}>
        <Curriculum searchParamsPromise={props.searchParams} />
      </Suspense>
    </div>
  );
}
