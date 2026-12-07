"use client";

import { Suspense } from "react";
import { usePathname } from "next/navigation";

/**
 * Active-link marker.
 *
 * Next 16's instant-navigation validation forbids `usePathname()` in a Client
 * Component outside `<Suspense>` on routes with dynamic params (this app has
 * `/students/[roll]`). The hook read is pushed down to this invisible leaf so
 * the rest of the nav stays in the static shell: when the link is active the
 * leaf renders both the `data-active` attribute (parent styles itself via
 * `group-has-[data-active]:`) and the highlight overlay.
 */
function Marker({ href }: { href: string }) {
  const pathname = usePathname();
  const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
  if (!active) return null;
  return (
    <span
      data-active=""
      aria-hidden
      className="absolute inset-0 rounded-lg border border-indigo-500/40 bg-indigo-500/15"
    />
  );
}

export default function ActiveMarker({ href }: { href: string }) {
  return (
    <Suspense fallback={null}>
      <Marker href={href} />
    </Suspense>
  );
}
