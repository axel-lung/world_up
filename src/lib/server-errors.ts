import { alertAdmin } from './admin-alerts';

// Server errors, e-mailed to the back-office's address (decided on 2026-12-14):
// where and how many, never the message, which may quote personal data and is
// in the logs. The first error waits a minute for those that come with it, then
// one e-mail an hour at most tells the rest.

const FIRST_WAIT_MS = 60_000;
const INTERVAL_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60_000;
const MAX_PLACES = 20;

interface Pending {
  places: Map<string, number>;
  timer?: NodeJS.Timeout;
  lastSentAt: number;
}

// On globalThis: Next.js bundles instrumentation.ts apart from the pages
const globalForErrors = globalThis as typeof globalThis & { serverErrors?: Pending };
const pending: Pending = (globalForErrors.serverErrors ??= { places: new Map(), lastSentAt: -Infinity });

async function send(): Promise<void> {
  pending.timer = undefined;
  const places = [...pending.places].sort((a, b) => b[1] - a[1]);
  const sent = await alertAdmin('serverErrors', {
    count: places.reduce((sum, [, count]) => sum + count, 0),
    lines: places.map(([place, count]) => `${count} × ${place}`),
  });
  // Not queued: the database may be down, which is worth telling once it is back
  if (!sent) return schedule(RETRY_MS);
  pending.lastSentAt = Date.now();
  for (const [place, count] of places) {
    const left = (pending.places.get(place) ?? 0) - count;
    if (left > 0) pending.places.set(place, left);
    else pending.places.delete(place);
  }
  if (pending.places.size > 0) schedule();
}

function schedule(wait = Math.max(FIRST_WAIT_MS, pending.lastSentAt + INTERVAL_MS - Date.now())): void {
  if (pending.timer) return;
  pending.timer = setTimeout(() => void send(), wait);
  pending.timer.unref();
}

/** Counts an error the server met at `place`: a route's pattern or a job's name, never an address with its values. */
export function reportServerError(place: string): void {
  // In development, the terminal shows it
  if (process.env.NODE_ENV !== 'production' || !process.env.ADMIN_EMAIL) return;
  const known = pending.places.has(place) || pending.places.size < MAX_PLACES;
  const key = known ? place : '…';
  pending.places.set(key, (pending.places.get(key) ?? 0) + 1);
  schedule();
}
