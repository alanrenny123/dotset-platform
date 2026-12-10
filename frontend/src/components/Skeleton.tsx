/** Loading skeleton block. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton border-2 border-rule ${className}`} aria-hidden />;
}

/** Full-page section skeleton used as a Suspense fallback. */
export function CardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-4">
      <div className="skeleton h-8 w-56 border-2 border-rule" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton h-16 w-full border-2 border-rule" />
      ))}
    </div>
  );
}
