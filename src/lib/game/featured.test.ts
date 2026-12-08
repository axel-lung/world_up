import { describe, expect, it } from 'vitest';
import { drawsFeatured, featuredChances, rotationRegion, weekSunday } from './featured';

describe('rotationRegion', () => {
  const regions = ['Occitanie', 'Bretagne', 'Île-de-France', 'Bretagne'];

  it('goes through the regions in alphabetical order, one a week', () => {
    const weeks = ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'];
    const picked = weeks.map((week) => rotationRegion(regions, week));
    expect(new Set(picked.slice(0, 3)).size).toBe(3);
    expect(picked[3]).toBe(picked[0]);
    const sorted = ['Bretagne', 'Île-de-France', 'Occitanie'];
    const start = sorted.indexOf(picked[0]!);
    expect(picked.slice(0, 3)).toEqual([0, 1, 2].map((i) => sorted[(start + i) % 3]));
  });

  it('is the same whatever the order it is given', () => {
    expect(rotationRegion([...regions].reverse(), '2026-12-07')).toBe(rotationRegion(regions, '2026-12-07'));
  });

  it('is null without a region', () => {
    expect(rotationRegion([], '2026-12-07')).toBeNull();
  });
});

describe('featuredChances', () => {
  it('shares out exactly the rarity’s odds among its cards', () => {
    const chances = featuredChances(200_000, 250_000, 30, 400);
    expect(chances.featuredCard * 30 + chances.otherCard * 370).toBeCloseTo(200_000, 6);
    expect(chances.featuredCard).toBeGreaterThan(chances.otherCard);
    expect(chances.otherCard).toBeCloseTo((200_000 * 0.75) / 400, 9);
  });

  it('is the uniform draw when the rarity has no featured card', () => {
    const chances = featuredChances(200_000, 250_000, 0, 400);
    expect(chances.otherCard).toBeCloseTo(500, 9);
    expect(chances.anyFeatured).toBe(0);
  });
});

describe('drawsFeatured', () => {
  it('takes the share of the tickets, only with featured cards', () => {
    expect(drawsFeatured(250_000, 3, 249_999)).toBe(true);
    expect(drawsFeatured(250_000, 3, 250_000)).toBe(false);
    expect(drawsFeatured(250_000, 0, 0)).toBe(false);
  });
});

describe('weekSunday', () => {
  it('ends the week six days after its Monday', () => {
    expect(weekSunday('2026-12-28')).toBe('2027-01-03');
  });
});
