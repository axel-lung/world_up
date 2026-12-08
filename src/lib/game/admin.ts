import { and, desc, eq, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type Database, db, type Transaction } from '@/db';
import {
  auctions,
  auditLog,
  cards,
  challenges,
  featuredWeeks,
  fusionCosts,
  gameRules,
  marketPrices,
  marketRules,
  rarityOdds,
  resaleValues,
  streakRewards,
  trades,
  users,
} from '@/db/schema';
import { RARITIES, type Rarity } from '@/lib/rarity';
import { auctionState } from './auctions';
import { type OddsSet, validOdds } from './draw';
import { type CatalogEntry, getChallengeCatalog } from './challenges';
import {
  type ChallengeRules,
  type FeaturedRules,
  type GameRules,
  getFusionCosts,
  getGameRules,
  getMarketPrices,
  getMarketRules,
  getResaleValues,
  getStreakRewards,
  type MarketRules,
  type MiniGameRules,
  type PackRules,
  type PriceRange,
  type RepairRules,
  type VisitRules,
  visibleCardsByRarity,
} from './rules';
import type { StreakReward } from './streak';
import { parisWeek } from './challenge';
import type { FeaturedTheme } from './featured';
import { featuredCounts } from './featured-weeks';
import { tradeState } from './trades';

// The back-office's changes to the game rules: one transaction each, with its
// audit_log row. Odds are never updated: a change is a new dated set.

export class RulesError extends Error {
  constructor(
    readonly code: 'oddsSum' | 'oddsNoCards' | 'oddsInPast' | 'pricesOrder' | 'unchanged' | 'featuredPast' | 'featuredNoCards',
  ) {
    super(code);
  }
}

export type RulesErrorCode = RulesError['code'];

function audit(tx: Transaction, adminId: string, action: string, collectionId: number, details: Record<string, unknown>) {
  return tx.insert(auditLog).values({ adminId, action, targetType: 'collection', targetId: String(collectionId), details });
}

/** Some of the rows' game rules: the pack rules, the streak's repair price or the on-site visits. */
export async function updateGameRules(
  database: Database,
  adminId: string,
  collectionId: number,
  rules: PackRules | RepairRules | VisitRules | ChallengeRules | FeaturedRules | MiniGameRules,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${gameRules} WHERE ${gameRules.collectionId} = ${collectionId} FOR UPDATE`);
    const before = await getGameRules(tx, collectionId);
    const keys = Object.keys(rules) as (keyof GameRules)[];
    if (keys.every((key) => before[key] === rules[key as keyof typeof rules])) throw new RulesError('unchanged');
    await tx
      .update(gameRules)
      .set({ ...rules, updatedAt: sql`now()` })
      .where(eq(gameRules.collectionId, collectionId));
    const from = Object.fromEntries(keys.map((key) => [key, before[key]]));
    await audit(tx, adminId, 'rules.update', collectionId, { from, to: rules });
  });
}

export async function updateResaleValues(
  database: Database,
  adminId: string,
  collectionId: number,
  values: Record<Rarity, number>,
): Promise<void> {
  await database.transaction(async (tx) => {
    const before = await getResaleValues(tx, collectionId);
    if (RARITIES.every((rarity) => before[rarity] === values[rarity])) throw new RulesError('unchanged');
    await tx
      .insert(resaleValues)
      .values(RARITIES.map((rarity) => ({ collectionId, rarity, coins: values[rarity] })))
      .onConflictDoUpdate({
        target: [resaleValues.collectionId, resaleValues.rarity],
        set: { coins: sql.raw('excluded."coins"') },
      });
    await audit(tx, adminId, 'resale.update', collectionId, { from: before, to: values });
  });
}

/** What a fusion of each rarity takes; 0 closes the rarity's fusion. */
export async function updateFusionCosts(
  database: Database,
  adminId: string,
  collectionId: number,
  costs: Record<Rarity, number>,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${gameRules} WHERE ${gameRules.collectionId} = ${collectionId} FOR UPDATE`);
    const stored = await getFusionCosts(tx, collectionId);
    const before = Object.fromEntries(RARITIES.map((rarity) => [rarity, stored[rarity] ?? 0])) as Record<Rarity, number>;
    // Nothing is above the rarest
    const after = { ...costs, [RARITIES[0]]: 0 };
    if (RARITIES.every((rarity) => before[rarity] === after[rarity])) throw new RulesError('unchanged');
    await tx.delete(fusionCosts).where(eq(fusionCosts.collectionId, collectionId));
    const rows = RARITIES.filter((rarity) => after[rarity] > 0).map((rarity) => ({ collectionId, rarity, copies: after[rarity] }));
    if (rows.length > 0) await tx.insert(fusionCosts).values(rows);
    await audit(tx, adminId, 'fusion.update', collectionId, { from: before, to: after });
  });
}

/** The challenge catalogue's thresholds, coins and switches; the running week keeps its own terms. */
export async function updateChallenges(
  database: Database,
  adminId: string,
  collectionId: number,
  changes: Pick<CatalogEntry, 'id' | 'threshold' | 'rewardCoins' | 'active'>[],
): Promise<void> {
  // "15 · 50 · on", one per challenge code, for the journal
  const summary = (entry: Pick<CatalogEntry, 'threshold' | 'rewardCoins' | 'active'>) =>
    `${entry.threshold} · ${entry.rewardCoins} · ${entry.active ? 'on' : 'off'}`;
  await database.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${gameRules} WHERE ${gameRules.collectionId} = ${collectionId} FOR UPDATE`);
    const catalog = new Map((await getChallengeCatalog(tx, collectionId)).map((entry) => [entry.id, entry]));
    const changed = changes.filter((change) => {
      const before = catalog.get(change.id);
      return before && summary(before) !== summary(change);
    });
    if (changed.length === 0) throw new RulesError('unchanged');
    const from: Record<string, string> = {};
    const to: Record<string, string> = {};
    for (const change of changed) {
      const before = catalog.get(change.id)!;
      await tx
        .update(challenges)
        .set({ threshold: change.threshold, rewardCoins: change.rewardCoins, active: change.active })
        .where(and(eq(challenges.id, change.id), eq(challenges.collectionId, collectionId)));
      from[before.code] = summary(before);
      to[before.code] = summary(change);
    }
    await audit(tx, adminId, 'challenges.update', collectionId, { from, to });
  });
}

/** The trade and auction rules, switches included: off, they stop new offers, sales and bids at once. */
export async function updateMarketRules(
  database: Database,
  adminId: string,
  collectionId: number,
  rules: MarketRules,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${marketRules} WHERE ${marketRules.collectionId} = ${collectionId} FOR UPDATE`);
    const before = await getMarketRules(tx, collectionId);
    // The durations are a list: compared by value
    const same = (key: keyof MarketRules) => JSON.stringify(before[key]) === JSON.stringify(rules[key]);
    if ((Object.keys(rules) as (keyof MarketRules)[]).every(same)) throw new RulesError('unchanged');
    await tx
      .update(marketRules)
      .set({ ...rules, updatedAt: sql`now()` })
      .where(eq(marketRules.collectionId, collectionId));
    await audit(tx, adminId, 'market.update', collectionId, { from: before, to: rules });
  });
}

/** An auction's price range by rarity. Running auctions keep their prices; new bids stay under the new ceiling. */
export async function updateMarketPrices(
  database: Database,
  adminId: string,
  collectionId: number,
  prices: Record<Rarity, PriceRange>,
): Promise<void> {
  if (RARITIES.some((rarity) => prices[rarity].min > prices[rarity].max)) throw new RulesError('pricesOrder');
  await database.transaction(async (tx) => {
    const before = await getMarketPrices(tx, collectionId);
    if (JSON.stringify(before) === JSON.stringify(prices)) throw new RulesError('unchanged');
    await tx
      .insert(marketPrices)
      .values(RARITIES.map((rarity) => ({ collectionId, rarity, minPrice: prices[rarity].min, maxPrice: prices[rarity].max })))
      .onConflictDoUpdate({
        target: [marketPrices.collectionId, marketPrices.rarity],
        set: { minPrice: sql.raw('excluded."min_price"'), maxPrice: sql.raw('excluded."max_price"') },
      });
    await audit(tx, adminId, 'prices.update', collectionId, { from: before, to: prices });
  });
}

/**
 * The daily streak's milestones, replaced as a whole: a streak already past
 * a new milestone doesn't get it, the next ones do.
 */
export async function updateStreakRewards(
  database: Database,
  adminId: string,
  collectionId: number,
  rewards: StreakReward[],
): Promise<void> {
  const sorted = rewards.map(({ days, packs }) => ({ days, packs })).sort((a, b) => a.days - b.days);
  await database.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${gameRules} WHERE ${gameRules.collectionId} = ${collectionId} FOR UPDATE`);
    const before = await getStreakRewards(tx, collectionId);
    if (JSON.stringify(before) === JSON.stringify(sorted)) throw new RulesError('unchanged');
    await tx.delete(streakRewards).where(eq(streakRewards.collectionId, collectionId));
    if (sorted.length > 0) await tx.insert(streakRewards).values(sorted.map((reward) => ({ collectionId, ...reward })));
    await audit(tx, adminId, 'streak.update', collectionId, { from: before, to: sorted });
  });
}

/**
 * Publishes a new set of odds, valid from `validFrom` (now or later: a draw
 * already made always keeps the odds it was made with). Every rarity with a
 * chance to come out needs visible cards.
 */
export async function publishOdds(
  database: Database,
  adminId: string,
  collectionId: number,
  odds: OddsSet,
  validFrom: Date,
  now: Date,
): Promise<void> {
  if (!validOdds(odds)) throw new RulesError('oddsSum');
  // A minute's grace for the time the form took to send
  if (validFrom.getTime() < now.getTime() - 60_000) throw new RulesError('oddsInPast');
  const visible = await visibleCardsByRarity(collectionId);
  if (RARITIES.some((rarity) => odds[rarity] > 0 && visible[rarity] === 0)) throw new RulesError('oddsNoCards');
  const from = validFrom < now ? now : validFrom;
  await database.transaction(async (tx) => {
    await tx.insert(rarityOdds).values(RARITIES.map((rarity) => ({ collectionId, rarity, perMillion: odds[rarity], validFrom: from })));
    await audit(tx, adminId, 'odds.publish', collectionId, { validFrom: from.toISOString(), odds });
  });
}

/**
 * Plans a week's featured theme, or changes a week planned: only a week that
 * hasn't begun, since a week begun keeps what it drew with. The theme must
 * feature visible cards.
 */
export async function planFeaturedWeek(
  database: Database,
  adminId: string,
  collectionId: number,
  plan: FeaturedTheme & { week: string; sharePerMillion: number },
  now: Date,
): Promise<void> {
  if (plan.week <= parisWeek(now) || parisWeek(new Date(`${plan.week}T12:00:00Z`)) !== plan.week) {
    throw new RulesError('featuredPast');
  }
  const counts = await featuredCounts(database, collectionId, plan);
  if (Object.values(counts).every((count) => count.featured === 0)) throw new RulesError('featuredNoCards');
  await database.transaction(async (tx) => {
    const row = { kind: plan.kind, value: plan.kind === 'unesco' ? null : plan.value, sharePerMillion: plan.sharePerMillion, planned: true };
    await tx
      .insert(featuredWeeks)
      .values({ collectionId, week: plan.week, ...row })
      .onConflictDoUpdate({ target: [featuredWeeks.collectionId, featuredWeeks.week], set: row });
    await audit(tx, adminId, 'featured.plan', collectionId, { week: plan.week, ...row });
  });
}

/** Gives a planned week that hasn't begun back to the rotation. */
export async function cancelFeaturedWeek(database: Database, adminId: string, collectionId: number, week: string, now: Date) {
  if (week <= parisWeek(now)) throw new RulesError('featuredPast');
  await database.transaction(async (tx) => {
    const removed = await tx
      .delete(featuredWeeks)
      .where(and(eq(featuredWeeks.collectionId, collectionId), eq(featuredWeeks.week, week)))
      .returning({ week: featuredWeeks.week });
    if (removed.length === 0) throw new RulesError('unchanged');
    await audit(tx, adminId, 'featured.cancel', collectionId, { week });
  });
}

const seller = alias(users, 'seller');
const leader = alias(users, 'leader');
const proposer = alias(users, 'proposer');
const recipient = alias(users, 'recipient');

/** A side of a trade as one line: "château de chambord ×2, pont du gard". */
const tradeSide = (side: 'proposer' | 'recipient') => sql<string>`(
  SELECT string_agg(c.name || CASE WHEN ti.quantity > 1 THEN ' ×' || ti.quantity ELSE '' END, ', ' ORDER BY c.name)
  FROM trade_items AS ti JOIN cards AS c ON c.id = ti.card_id
  WHERE ti.trade_id = ${trades.id} AND ti.side = ${side}
)`;

/**
 * The latest auctions and trades, all states, for the back-office: to spot
 * accounts passing cards or coins to each other. With `userId`, only those the
 * player took part in (sold, led, bid, proposed or received).
 */
export async function listMarketActivity({ userId, limit = 100 }: { userId?: string | null; limit?: number }) {
  const now = new Date();
  const [auctionRows, tradeRows] = await Promise.all([
    db
      .select({
        id: auctions.id,
        card: cards.name,
        cardId: auctions.cardId,
        seller: seller.name,
        leader: leader.name,
        sellerId: auctions.sellerId,
        leaderId: auctions.leaderId,
        price: auctions.currentPrice,
        bidCount: auctions.bidCount,
        status: auctions.status,
        createdAt: auctions.createdAt,
        endsAt: auctions.endsAt,
      })
      .from(auctions)
      .innerJoin(cards, eq(cards.id, auctions.cardId))
      .leftJoin(seller, eq(seller.id, auctions.sellerId))
      .leftJoin(leader, eq(leader.id, auctions.leaderId))
      .where(
        userId
          ? or(
              eq(auctions.sellerId, userId),
              eq(auctions.leaderId, userId),
              sql`EXISTS (SELECT 1 FROM bids AS b WHERE b.auction_id = ${auctions.id} AND b.bidder_id = ${userId})`,
            )
          : undefined,
      )
      .orderBy(desc(auctions.createdAt), desc(auctions.id))
      .limit(limit),
    db
      .select({
        id: trades.id,
        proposer: proposer.name,
        recipient: recipient.name,
        proposerId: trades.proposerId,
        recipientId: trades.recipientId,
        gives: tradeSide('proposer'),
        gets: tradeSide('recipient'),
        status: trades.status,
        createdAt: trades.createdAt,
        expiresAt: trades.expiresAt,
      })
      .from(trades)
      .leftJoin(proposer, eq(proposer.id, trades.proposerId))
      .leftJoin(recipient, eq(recipient.id, trades.recipientId))
      .where(userId ? or(eq(trades.proposerId, userId), eq(trades.recipientId, userId)) : undefined)
      .orderBy(desc(trades.createdAt), desc(trades.id))
      .limit(limit),
  ]);
  return {
    auctions: auctionRows.map((row) => ({ ...row, state: auctionState(row, now) })),
    trades: tradeRows.map((row) => ({ ...row, state: tradeState(row, now) })),
  };
}
