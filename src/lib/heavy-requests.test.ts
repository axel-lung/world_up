import { describe, expect, it } from 'vitest';
import { allowHeavy } from './heavy-requests';

describe('allowHeavy', () => {
  it('counts each player and each request apart, and starts again after the minute', () => {
    const times = (count: number, player: string, now: number) =>
      Array.from({ length: count }, () => allowHeavy('practiceRound', player, now)).filter(Boolean).length;
    expect(times(40, 'anna', 0)).toBe(30);
    expect(times(1, 'bruno', 0)).toBe(1);
    expect(allowHeavy('gamePhoto', 'anna', 0)).toBe(true);
    expect(allowHeavy('practiceRound', 'anna', 59_999)).toBe(false);
    expect(allowHeavy('practiceRound', 'anna', 60_000)).toBe(true);
  });
});
