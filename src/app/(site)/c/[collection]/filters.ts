import { z } from 'zod';
import { COLLECTION_MAX_PAGES, COLLECTION_TABS, type CollectionTab } from '@/lib/game/collection';
import { MARKET_MAX_PAGES, MARKET_SORTS } from '@/lib/game/market';
import { DEPARTMENT_CODE } from '@/lib/map/departments';
import { RARITIES } from '@/lib/rarity';

type SearchParams = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** How many pages a list shows, from the first ("Voir plus"): 1 when malformed, `max` at most. */
const pagesShown = (max: number) =>
  z.coerce.number().int().min(1).catch(1).transform((pages) => Math.min(pages, max));

// Unknown or malformed parameters fall back to their default
const gridSchema = z.object({
  rarity: z.enum(RARITIES).nullable().catch(null),
  series: z.string().max(100).nullable().catch(null),
  // A department's cards (?dept=21), from the map's "Voir les cartes"
  department: z.string().regex(DEPARTMENT_CODE).nullable().catch(null),
  // How many pages the grid shows, from the first
  page: pagesShown(COLLECTION_MAX_PAGES),
});

/** The grid's filters; `tabs` are the page's tabs, the first one being the default. */
export function parseGridParams(
  params: SearchParams,
  tabs: readonly [CollectionTab, ...CollectionTab[]] = COLLECTION_TABS,
) {
  return gridSchema.extend({ tab: z.enum(tabs).catch(tabs[0]) }).parse({
    tab: one(params.tab) ?? tabs[0],
    rarity: one(params.rarity) || null,
    series: one(params.series) || null,
    department: one(params.dept) || null,
    page: one(params.page) ?? 1,
  });
}

const resaleSchema = z.object({
  sold: z.coerce.number().int().min(0).nullable().catch(null),
  coins: z.coerce.number().int().min(0).catch(0),
  error: z.enum(['noDuplicate', 'notEnoughCoins']).nullable().catch(null),
});

/** The outcome of a resale, which resellAction puts in the address it returns to. */
export function parseResaleParams(params: SearchParams) {
  return resaleSchema.parse({
    sold: one(params.sold) ?? null,
    coins: one(params.coins) ?? 0,
    error: one(params.error) ?? null,
  });
}

const marketSchema = gridSchema.omit({ department: true }).extend({
  page: pagesShown(MARKET_MAX_PAGES),
  card: z.string().max(200).nullable().catch(null),
  missing: z.boolean().catch(false),
  wished: z.boolean().catch(false),
  sort: z.enum(MARKET_SORTS).catch(MARKET_SORTS[0]),
});

/** The market's filters and sort, from its address. */
export function parseMarketParams(params: SearchParams) {
  return marketSchema.parse({
    rarity: one(params.rarity) || null,
    series: one(params.series) || null,
    card: one(params.card) || null,
    missing: one(params.missing) === '1',
    wished: one(params.wished) === '1',
    sort: one(params.sort) ?? MARKET_SORTS[0],
    page: one(params.page) ?? 1,
  });
}

export type MarketParams = ReturnType<typeof parseMarketParams>;

const fusionSchema = z.object({
  fusion: z.coerce.number().int().positive().nullable().catch(null),
  wished: z.boolean().catch(false),
  error: z.enum(['fusionClosed', 'notEnoughDuplicates']).nullable().catch(null),
});

/** The outcome of a fusion, which fuseAction puts in the address it returns to. */
export function parseFusionParams(params: SearchParams) {
  return fusionSchema.parse({
    fusion: one(params.fusion) ?? null,
    wished: one(params.wished) === '1',
    error: one(params.error) ?? null,
  });
}

const claimSchema = z.object({
  coins: z.coerce.number().int().min(0).nullable().catch(null),
  packs: z.coerce.number().int().min(0).catch(0),
  error: z.enum(['challengeNotDone', 'challengeOver']).nullable().catch(null),
});

/** The outcome of a challenge's claim, which claimChallengeAction puts in the address it returns to. */
export function parseClaimParams(params: SearchParams) {
  return claimSchema.parse({
    coins: one(params.coins) ?? null,
    packs: one(params.packs) ?? 0,
    error: one(params.error) ?? null,
  });
}
