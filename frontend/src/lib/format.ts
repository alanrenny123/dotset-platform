/**
 * Deterministic date formatting.
 *
 * Server (Node) and client (browser) default to different locales — the server
 * rendered `12/4/2026` while the browser expected `4/12/2026`, which breaks
 * hydration. Pinning locale + timezone makes both renders byte-identical.
 */

const DATE = { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" } as const;
const DATE_TIME = {
  ...DATE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
} as const;
const TIME = { hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false } as const;

/** "4 Dec 2026" */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", DATE);
}

/** "04 Dec 2026, 10:44" (24h, UTC) */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", DATE_TIME);
}

/** "10:44" (24h, UTC) */
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", TIME);
}
