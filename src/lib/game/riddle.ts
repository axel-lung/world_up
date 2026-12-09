import type { RandomInt } from './draw';
import type { MiniGameRules } from './rules';

// "Quel est ce monument ?" (decided on 2026-12-08), the pure part: what of
// the photo each step shows, the coins for each try, the wrong choices.
// src/lib/game/riddles.ts runs it.

/** Four choices: the riddle is over at the latest with the fourth answer. */
export const RIDDLE_CHOICES = 4;

/** The share of the photo's width and height shown after 0, 1, 2 and 3 wrong answers. */
export const RIDDLE_STEPS = [0.22, 0.4, 0.65, 1] as const;

export const lastStep = RIDDLE_STEPS.length - 1;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The detail a step shows: a share of the photo around the focus (shares of
 * its width and height), moved inside the photo where it would overflow. Each
 * step holds the previous one.
 */
export function cropRect(width: number, height: number, focusX: number, focusY: number, step: number): Rect {
  const share = RIDDLE_STEPS[Math.min(Math.max(step, 0), lastStep)];
  const w = Math.max(1, Math.round(width * share));
  const h = Math.max(1, Math.round(height * share));
  const clamp = (value: number, max: number) => Math.min(Math.max(Math.round(value), 0), max);
  return { left: clamp(focusX * width - w / 2, width - w), top: clamp(focusY * height - h / 2, height - h), width: w, height: h };
}

/** The focus of a day's detail, in the middle part of the photo, where the monument usually is. */
export function drawFocus(random: RandomInt): { x: number; y: number } {
  return { x: 0.3 + random(401) / 1000, y: 0.3 + random(401) / 1000 };
}

/**
 * The coins for a riddle solved at this try (1 to 4): the rules' first three,
 * then nothing. A step whose time ran out counts as a try.
 */
export function riddleCoins(rules: MiniGameRules, tries: number): number {
  return [rules.riddleCoinsFirst, rules.riddleCoinsSecond, rules.riddleCoinsThird][tries - 1] ?? 0;
}

/**
 * The step shown after these losses (wrong answers and steps run out of
 * time): one more for each, the whole photo once solved.
 */
export function riddleStep(losses: number, solved: boolean): number {
  return solved ? lastStep : Math.min(losses, lastStep);
}

/** Whether the riddle is lost: as many losses as choices, the last step's time run out included. */
export function riddleLost(losses: number): boolean {
  return losses >= RIDDLE_CHOICES;
}

export interface DecoyCandidate {
  id: number;
  name: string;
  family: string | null;
}

/**
 * Three wrong choices: of the answer's family (a château for a château) as
 * long as it has some, then any; never the answer's name again.
 */
export function pickDecoys<T extends DecoyCandidate>(
  answer: DecoyCandidate,
  candidates: readonly T[],
  random: RandomInt,
  count = RIDDLE_CHOICES - 1,
): T[] {
  const names = new Set([answer.name]);
  const pool = candidates.filter((c) => c.id !== answer.id).sort((a, b) => a.id - b.id);
  const picked: T[] = [];
  const take = (from: T[]) => {
    const left = from.filter((c) => !names.has(c.name));
    while (picked.length < count && left.length > 0) {
      const [choice] = left.splice(random(left.length), 1);
      if (names.has(choice.name)) continue;
      names.add(choice.name);
      picked.push(choice);
    }
  };
  if (answer.family) take(pool.filter((c) => c.family === answer.family));
  take(pool);
  return picked;
}

/** The choices in the order they show: by name, so that the answer's place tells nothing. */
export function orderChoices<T extends { name: string; id: number }>(choices: T[]): T[] {
  return [...choices].sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.id - b.id);
}
