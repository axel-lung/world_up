import { describe, expect, it } from 'vitest';
import { parisWeek, pickChallenges, shiftWeek } from './challenge';

describe('parisWeek', () => {
  it('gives the Monday of the week', () => {
    // Monday 7 December 2026
    expect(parisWeek(new Date('2026-12-07T12:00:00Z'))).toBe('2026-12-07');
    expect(parisWeek(new Date('2026-12-10T12:00:00Z'))).toBe('2026-12-07');
    expect(parisWeek(new Date('2026-12-13T12:00:00Z'))).toBe('2026-12-07');
  });

  it('turns at midnight in Paris, not in UTC', () => {
    // Sunday 23:30 UTC is already Monday 00:30 in Paris (UTC+1 in winter)
    expect(parisWeek(new Date('2026-12-13T23:30:00Z'))).toBe('2026-12-14');
    expect(parisWeek(new Date('2026-12-13T22:30:00Z'))).toBe('2026-12-07');
    // UTC+2 in summer
    expect(parisWeek(new Date('2026-06-14T22:30:00Z'))).toBe('2026-06-15');
  });
});

describe('shiftWeek', () => {
  it('moves by whole weeks, across months and years', () => {
    expect(shiftWeek('2026-12-28', 1)).toBe('2027-01-04');
    expect(shiftWeek('2026-12-07', -1)).toBe('2026-11-30');
  });
});

describe('pickChallenges', () => {
  const catalog = [
    { id: 1, kind: 'packs_opened' },
    { id: 2, kind: 'packs_opened' },
    { id: 3, kind: 'new_cards' },
    { id: 4, kind: 'fusions' },
  ];

  it('picks different kinds while it can', () => {
    for (let seed = 0; seed < 4; seed++) {
      const picked = pickChallenges(catalog, 3, (max) => seed % max);
      expect(new Set(picked.map((c) => c.kind)).size).toBe(3);
    }
  });

  it('repeats a kind once the kinds run out, never a challenge', () => {
    const picked = pickChallenges(catalog, 4, () => 0);
    expect(new Set(picked.map((c) => c.id)).size).toBe(4);
  });

  it('picks no more than the catalogue holds', () => {
    expect(pickChallenges(catalog.slice(0, 2), 3, () => 0)).toHaveLength(2);
    expect(pickChallenges([], 3, () => 0)).toEqual([]);
  });
});
