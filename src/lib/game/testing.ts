import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import {
  achievements,
  auctions,
  cards,
  cardVisits,
  challengeClaims,
  challenges,
  collections,
  dailyGeoRounds,
  dailyRiddles,
  featuredBadges,
  featuredWeeks,
  fusionCosts,
  fusions,
  gameRules,
  geoGuesses,
  marketPrices,
  marketRules,
  notifications,
  rarityOdds,
  resaleValues,
  riddleAttempts,
  series,
  streakRewards,
  trades,
  users,
  weeklyChallenges,
  wishlistItems,
} from '@/db/schema';
import type { CatalogCard } from '@/lib/catalog/export-format';
import { importCatalog } from '@/lib/catalog/import';
import { testCatalog } from '@/lib/catalog/testing';
import { RARITIES } from '@/lib/rarity';
import type { OddsSet } from './draw';
import type { GameRules, MarketRules } from './rules';
import type { StreakReward } from './streak';

// Throwaway collections and players for the game's database tests.

export const ODDS_IN_THE_PAST = new Date('2026-01-01T00:00:00Z');

export const TEST_RESALE = { legendary: 500, ultra: 100, super: 50, rare: 10, uncommon: 5, common: 2 } as const;

export interface TestCollection {
  id: number;
  slug: string;
}

export async function createTestCollection(
  list: CatalogCard[],
  {
    rules = {},
    market = {},
    odds,
    streak = [],
  }: { rules?: Partial<GameRules>; market?: Partial<MarketRules>; odds: OddsSet; streak?: StreakReward[] },
): Promise<TestCollection> {
  const slug = `test-${randomUUID().slice(0, 8)}`;
  const [{ id }] = await db
    .insert(collections)
    .values({ slug, name: 'Test', active: true })
    .returning({ id: collections.id });
  await importCatalog(db, testCatalog(list, slug));
  // No coins for an opening unless the test sets them: the balances checked
  // elsewhere come from resales, achievements and auctions
  await db.insert(gameRules).values({ collectionId: id, coinsPerOpening: 0, ...rules });
  await db.insert(resaleValues).values(RARITIES.map((rarity) => ({ collectionId: id, rarity, coins: TEST_RESALE[rarity] })));
  await db.insert(marketRules).values({ collectionId: id, ...market });
  // Auction prices from the resale value to 100 times it, like the seed
  await db.insert(marketPrices).values(
    RARITIES.map((rarity) => ({ collectionId: id, rarity, minPrice: TEST_RESALE[rarity], maxPrice: TEST_RESALE[rarity] * 100 })),
  );
  await db
    .insert(rarityOdds)
    .values(RARITIES.map((rarity) => ({ collectionId: id, rarity, perMillion: odds[rarity], validFrom: ODDS_IN_THE_PAST })));
  await db.insert(achievements).values([
    { collectionId: id, code: 'packs-1', kind: 'packs_opened', threshold: 1, rewardCoins: 5, position: 1 },
    { collectionId: id, code: 'packs-3', kind: 'packs_opened', threshold: 3, rewardCoins: 20, position: 2 },
  ]);
  if (streak.length > 0) await db.insert(streakRewards).values(streak.map((reward) => ({ collectionId: id, ...reward })));
  return { id, slug };
}

export async function createTestPlayer(): Promise<string> {
  const tag = randomUUID().slice(0, 12);
  const [{ id }] = await db
    .insert(users)
    .values({ name: `joueur-${tag}`, email: `${tag}@example.test`, emailVerified: true, birthDate: '1990-01-01' })
    .returning({ id: users.id });
  return id;
}

/** Deletes the players (their game rows go with them), then the collections. */
export async function deleteTestData(collectionIds: number[], userIds: string[]) {
  if (userIds.length > 0) await db.delete(users).where(inArray(users.id, userIds));
  if (collectionIds.length === 0) return;
  // Kept, with their players set null, for the other player's history
  await db.delete(trades).where(inArray(trades.collectionId, collectionIds));
  await db.delete(auctions).where(inArray(auctions.collectionId, collectionIds));
  await db.delete(notifications).where(inArray(notifications.collectionId, collectionIds));
  await db.delete(wishlistItems).where(inArray(wishlistItems.collectionId, collectionIds));
  await db.delete(cardVisits).where(inArray(cardVisits.collectionId, collectionIds));
  await db.delete(fusions).where(inArray(fusions.collectionId, collectionIds));
  await db.delete(fusionCosts).where(inArray(fusionCosts.collectionId, collectionIds));
  await db.delete(riddleAttempts).where(inArray(riddleAttempts.collectionId, collectionIds));
  await db.delete(dailyRiddles).where(inArray(dailyRiddles.collectionId, collectionIds));
  await db.delete(geoGuesses).where(inArray(geoGuesses.collectionId, collectionIds));
  await db.delete(dailyGeoRounds).where(inArray(dailyGeoRounds.collectionId, collectionIds));
  await db.delete(featuredWeeks).where(inArray(featuredWeeks.collectionId, collectionIds));
  await db.delete(challengeClaims).where(inArray(challengeClaims.collectionId, collectionIds));
  await db.delete(weeklyChallenges).where(inArray(weeklyChallenges.collectionId, collectionIds));
  await db.delete(challenges).where(inArray(challenges.collectionId, collectionIds));
  await db.delete(marketPrices).where(inArray(marketPrices.collectionId, collectionIds));
  await db.delete(marketRules).where(inArray(marketRules.collectionId, collectionIds));
  await db.delete(featuredBadges).where(inArray(featuredBadges.collectionId, collectionIds));
  await db.delete(achievements).where(inArray(achievements.collectionId, collectionIds));
  await db.delete(streakRewards).where(inArray(streakRewards.collectionId, collectionIds));
  await db.delete(rarityOdds).where(inArray(rarityOdds.collectionId, collectionIds));
  await db.delete(resaleValues).where(inArray(resaleValues.collectionId, collectionIds));
  await db.delete(gameRules).where(inArray(gameRules.collectionId, collectionIds));
  await db.delete(cards).where(inArray(cards.collectionId, collectionIds));
  await db.delete(series).where(inArray(series.collectionId, collectionIds));
  await db.delete(collections).where(inArray(collections.id, collectionIds));
}
