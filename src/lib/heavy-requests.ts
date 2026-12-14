import { createAttemptLimit } from './attempt-limit';

// The requests that cost the server the most, counted per player (decided on
// 2026-12-14): far above what playing takes, they stop a script from keeping
// the server busy. In memory, like the limits on sign-ins: one web process.

const MINUTE_MS = 60_000;

const limits = {
  // A photo read from the disk, and cut for the riddle
  gamePhoto: createAttemptLimit({ max: 120, windowMs: MINUTE_MS }),
  // Cards drawn among the whole catalogue
  practiceRound: createAttemptLimit({ max: 30, windowMs: MINUTE_MS }),
  // Every monument, over 24,000
  monumentList: createAttemptLimit({ max: 20, windowMs: MINUTE_MS }),
  // Every table the player has rows in
  accountExport: createAttemptLimit({ max: 10, windowMs: 60 * MINUTE_MS }),
};

/** True when the player may make this request once more; counts it. */
export function allowHeavy(request: keyof typeof limits, userId: string, now?: number): boolean {
  return limits[request].allow(userId, now);
}

/** What a route answers past the limit. */
export const tooManyRequests = () => new Response(null, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
