import type { OddsSet } from './draw';
import { PER_MILLION } from './draw';

// Featured packs (decided on 2026-12-08), the pure part: the rotation over
// the regions and the chances /odds publishes. src/lib/game/featured-weeks.ts
// reads and writes the weeks; packs.ts draws with them.

export type FeaturedKind = 'region' | 'department' | 'unesco';

export interface FeaturedTheme {
  kind: FeaturedKind;
  /** The region's name or the department's code; null for UNESCO. */
  value: string | null;
}

export interface FeaturedWeek extends FeaturedTheme {
  /** The week's Monday (Paris). */
  week: string;
  sharePerMillion: number;
  planned: boolean;
}

const WEEK_MS = 7 * 86_400_000;

/**
 * The region a week of the rotation features: the regions in alphabetical
 * order, one a week, so that anyone can tell which comes next. Null without
 * any region.
 */
export function rotationRegion(regions: readonly string[], week: string): string | null {
  if (regions.length === 0) return null;
  const sorted = [...new Set(regions)].sort((a, b) => a.localeCompare(b, 'fr'));
  const index = Math.floor(Date.parse(`${week}T00:00:00Z`) / WEEK_MS);
  return sorted[((index % sorted.length) + sorted.length) % sorted.length];
}

/** Whether a draw of this rarity is made among the featured monuments: a share of them, when there are some. */
export function drawsFeatured(sharePerMillion: number, featured: number, ticket: number): boolean {
  return featured > 0 && ticket < sharePerMillion;
}

export interface FeaturedChances {
  /** Featured visible cards of the rarity. */
  featured: number;
  /** All visible cards of the rarity. */
  total: number;
  /** A card's chance to be one given featured card, in parts per million (fractional). */
  featuredCard: number;
  /** A card's chance to be one given other card of the rarity. */
  otherCard: number;
  /** A card's chance to be any featured card of the rarity. */
  anyFeatured: number;
}

/**
 * Per draw of one card: the rarity by the published odds, then, a share of
 * the time, a featured monument of that rarity, otherwise any of them. A
 * featured monument can come out either way.
 */
export function featuredChances(odds: number, share: number, featured: number, total: number): FeaturedChances {
  if (total === 0) return { featured, total, featuredCard: 0, otherCard: 0, anyFeatured: 0 };
  const part = featured > 0 ? share / PER_MILLION : 0;
  const otherCard = (odds * (1 - part)) / total;
  const featuredCard = featured > 0 ? (odds * part) / featured + otherCard : 0;
  return { featured, total, featuredCard, otherCard, anyFeatured: featuredCard * featured };
}

/** The chance that one card of a pack is a featured monument, any rarity, in parts per million. */
export function anyFeaturedChance(
  odds: OddsSet,
  share: number,
  counts: Record<keyof OddsSet, { featured: number; total: number }>,
): number {
  return (Object.keys(odds) as (keyof OddsSet)[]).reduce(
    (sum, rarity) => sum + featuredChances(odds[rarity], share, counts[rarity].featured, counts[rarity].total).anyFeatured,
    0,
  );
}

/** The Sunday that ends the week starting on this Monday. */
export const weekSunday = (week: string) => new Date(Date.parse(`${week}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
