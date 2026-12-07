import type { RandomInt } from './draw';
import { parisDay } from './streak';

// Weekly challenges (decided on 2026-12-07), the pure part: the weeks, Monday
// to Sunday in Paris, and the week's draw. src/lib/game/challenges.ts runs it.

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
const dayString = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** The Monday of the Paris week holding `now`: "2026-12-07". */
export function parisWeek(now: Date): string {
  const day = dayNumber(parisDay(now));
  // 1970-01-01 was a Thursday
  return dayString(day - ((((day + 3) % 7) + 7) % 7));
}

/** The Monday a week before or after. */
export const shiftWeek = (week: string, weeks: number) => dayString(dayNumber(week) + 7 * weeks);

export interface CatalogChallenge {
  id: number;
  kind: string;
}

/**
 * `count` challenges of the catalogue, drawn uniformly, of different kinds as
 * long as the catalogue allows: a week asks for different things.
 */
export function pickChallenges<T extends CatalogChallenge>(catalog: T[], count: number, random: RandomInt): T[] {
  const left = [...catalog].sort((a, b) => a.id - b.id);
  const picked: T[] = [];
  while (picked.length < count && left.length > 0) {
    const kinds = new Set(picked.map((challenge) => challenge.kind));
    const fresh = left.filter((challenge) => !kinds.has(challenge.kind));
    const pool = fresh.length > 0 ? fresh : left;
    const choice = pool[random(pool.length)];
    picked.push(choice);
    left.splice(left.indexOf(choice), 1);
  }
  return picked;
}
