// The mini-games' clock (decided on 2026-12-09): each step of the riddle and
// each photo of the map game lasts game_rules.minigame_round_seconds (30) on
// the server's clock, from the moment it is shown. The page only displays the
// time left; the server decides when it ran out.

/** What an answer may take to travel, beyond the time shown: it still counts. */
export const ROUND_GRACE_MS = 3000;

/** When a step started at this moment runs out, as the player sees it. */
export function roundDeadline(startedAt: Date, seconds: number): Date {
  return new Date(startedAt.getTime() + seconds * 1000);
}

/** Whether an answer arriving now is too late: past the deadline and its grace. */
export function roundExpired(startedAt: Date, seconds: number, now: Date): boolean {
  return now.getTime() > roundDeadline(startedAt, seconds).getTime() + ROUND_GRACE_MS;
}

/** The milliseconds left to show, 0 once the deadline is past. */
export function roundRemainingMs(startedAt: Date, seconds: number, now: Date): number {
  return Math.max(0, roundDeadline(startedAt, seconds).getTime() - now.getTime());
}
