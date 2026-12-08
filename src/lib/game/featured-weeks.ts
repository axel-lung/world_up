import { and, asc, desc, eq, gt, isNotNull, isNull, type SQL, sql } from 'drizzle-orm';
import { type Database, db, type Transaction } from '@/db';
import { cards, featuredWeeks } from '@/db/schema';
import { departmentName } from '@/lib/map/departments';
import { RARITIES, type Rarity } from '@/lib/rarity';
import { parisWeek, shiftWeek } from './challenge';
import { type FeaturedTheme, type FeaturedWeek, rotationRegion } from './featured';
import { getGameRules } from './rules';

// Featured packs (decided on 2026-12-08): each Paris week, a region, a
// department or the UNESCO sites are featured. The published rarity odds don't
// change; a share of each card's draw (the week's share_per_million) is made
// among the featured monuments of the rarity drawn. A week is planned at
// /admin/rules; otherwise the rotation over the regions writes it on its
// first read, with game_rules.featured_share_per_million (0 stops it). Once
// begun, a week never changes, and /odds publishes every one.

type Executor = Database | Transaction;

const weekColumns = {
  week: featuredWeeks.week,
  kind: featuredWeeks.kind,
  value: featuredWeeks.value,
  sharePerMillion: featuredWeeks.sharePerMillion,
  planned: featuredWeeks.planned,
};

async function readWeek(executor: Executor, collectionId: number, week: string): Promise<FeaturedWeek | null> {
  const [row] = await executor
    .select(weekColumns)
    .from(featuredWeeks)
    .where(and(eq(featuredWeeks.collectionId, collectionId), eq(featuredWeeks.week, week)));
  return row ?? null;
}

/** The visible cards a theme features. */
export function featuredCondition(theme: FeaturedTheme): SQL {
  switch (theme.kind) {
    case 'region':
      return sql`${cards.region} = ${theme.value}`;
    case 'department':
      return sql`${cards.departmentCode} = ${theme.value}`;
    case 'unesco':
      return sql`${cards.unesco}`;
  }
}

/** The regions of the visible cards, which the rotation goes through. */
async function visibleRegions(executor: Executor, collectionId: number): Promise<string[]> {
  const rows = await executor
    .selectDistinct({ region: cards.region })
    .from(cards)
    .where(and(eq(cards.collectionId, collectionId), isNull(cards.hiddenReason), isNotNull(cards.region)));
  return rows.map((row) => row.region!);
}

/**
 * The week's featured theme, written by the rotation on its first read when
 * it wasn't planned, under a lock on the week so that two first readers
 * write once. Null when nothing is featured (the rotation stopped, and
 * nothing planned). Takes a transaction: the pack opening calls it in its own.
 */
export async function ensureFeaturedWeek(tx: Transaction, collectionId: number, week: string): Promise<FeaturedWeek | null> {
  const stored = await readWeek(tx, collectionId, week);
  if (stored) return stored;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`featured:${collectionId}:${week}`}, 0))`);
  const again = await readWeek(tx, collectionId, week);
  if (again) return again;
  const rules = await getGameRules(tx, collectionId);
  if (rules.featuredSharePerMillion <= 0) return null;
  const region = rotationRegion(await visibleRegions(tx, collectionId), week);
  if (!region) return null;
  const row = { week, kind: 'region' as const, value: region, sharePerMillion: rules.featuredSharePerMillion, planned: false };
  await tx.insert(featuredWeeks).values({ collectionId, ...row });
  return row;
}

/** This week's featured theme (written if need be), or null. */
export async function currentFeaturedWeek(collectionId: number, now: Date): Promise<FeaturedWeek | null> {
  const week = parisWeek(now);
  const stored = await readWeek(db, collectionId, week);
  if (stored) return stored;
  return db.transaction((tx) => ensureFeaturedWeek(tx, collectionId, week));
}

/** Visible cards of each rarity, and how many of them the theme features. */
export async function featuredCounts(
  executor: Executor,
  collectionId: number,
  theme: FeaturedTheme,
): Promise<Record<Rarity, { featured: number; total: number }>> {
  const rows = await executor
    .select({
      rarity: cards.rarity,
      total: sql<number>`count(*)::int`,
      featured: sql<number>`(count(*) FILTER (WHERE ${featuredCondition(theme)}))::int`,
    })
    .from(cards)
    .where(and(eq(cards.collectionId, collectionId), isNull(cards.hiddenReason)))
    .groupBy(cards.rarity);
  const counts = Object.fromEntries(RARITIES.map((rarity) => [rarity, { featured: 0, total: 0 }])) as Record<
    Rarity,
    { featured: number; total: number }
  >;
  for (const row of rows) counts[row.rarity] = { featured: row.featured, total: row.total };
  return counts;
}

/** Every featured week written, the latest first (those planned ahead included): /odds publishes them. */
export async function featuredHistory(collectionId: number): Promise<FeaturedWeek[]> {
  return db
    .select(weekColumns)
    .from(featuredWeeks)
    .where(eq(featuredWeeks.collectionId, collectionId))
    .orderBy(desc(featuredWeeks.week));
}

export interface UpcomingWeek {
  week: string;
  /** Planned at /admin/rules, or what the rotation would feature (null: nothing). */
  theme: FeaturedWeek | null;
}

/** The next weeks, after this one, as they stand: planned, or left to the rotation. For the back-office. */
export async function upcomingFeaturedWeeks(collectionId: number, now: Date, count: number): Promise<UpcomingWeek[]> {
  const current = parisWeek(now);
  const [rules, regions, planned] = await Promise.all([
    getGameRules(db, collectionId),
    visibleRegions(db, collectionId),
    db
      .select(weekColumns)
      .from(featuredWeeks)
      .where(and(eq(featuredWeeks.collectionId, collectionId), gt(featuredWeeks.week, current)))
      .orderBy(asc(featuredWeeks.week)),
  ]);
  const byWeek = new Map(planned.map((row) => [row.week, row]));
  return Array.from({ length: count }, (_, index) => {
    const week = shiftWeek(current, index + 1);
    const stored = byWeek.get(week);
    if (stored) return { week, theme: stored };
    const region = rules.featuredSharePerMillion > 0 ? rotationRegion(regions, week) : null;
    return {
      week,
      theme: region
        ? { week, kind: 'region', value: region, sharePerMillion: rules.featuredSharePerMillion, planned: false }
        : null,
    };
  });
}

/** The regions and departments a week can feature: those of visible cards, for the back-office's lists. */
export async function featuredChoices(collectionId: number) {
  const [regions, departments] = await Promise.all([
    visibleRegions(db, collectionId),
    db
      .selectDistinct({ code: cards.departmentCode })
      .from(cards)
      .where(and(eq(cards.collectionId, collectionId), isNull(cards.hiddenReason), isNotNull(cards.departmentCode))),
  ]);
  return {
    regions: regions.sort((a, b) => a.localeCompare(b, 'fr')),
    departments: departments
      .map((row) => ({ code: row.code!, name: departmentName(row.code) ?? row.code! }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

/** A theme as the pages name it: the region, "Côte-d'Or (21)", or null for UNESCO (the page words it). */
export function featuredPlace(theme: FeaturedTheme): string | null {
  if (theme.kind === 'region') return theme.value;
  if (theme.kind === 'department' && theme.value) return `${departmentName(theme.value) ?? theme.value} (${theme.value})`;
  return null;
}
