import { and, asc, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { type Database, db, type Transaction } from '@/db';
import { cards, fusions, userCards } from '@/db/schema';
import { RARITIES, type Rarity } from '@/lib/rarity';
import { type AwardedAchievement, awardAchievements } from './achievements';
import type { RandomInt } from './draw';
import { secureRandom } from './draw';
import { fusionTarget, pickConsumed, spareCopies } from './fusion';
import { GameError } from './game-error';
import { reservedCopies } from './holds';
import { getFusionCosts } from './rules';
import { fulfilWishes } from './wishlist';

// Fusing duplicates (decided on 2026-12-07): fusion_costs.copies spare copies
// of a rarity make one card of the rarity above, drawn uniformly among the
// visible cards of that rarity the player lacks (among all of them once they
// lack none). The player always keeps one copy of each card, and never gives
// a copy reserved by a trade or an auction.

/**
 * Visible cards of `rarity` the player lacks: what a fusion draws from. The
 * subquery names its tables: a single-table select prints its columns bare.
 */
const lackingCards = (userId: string, collectionId: number, rarity: Rarity) =>
  and(
    eq(cards.collectionId, collectionId),
    eq(cards.rarity, rarity),
    isNull(cards.hiddenReason),
    sql`NOT EXISTS (SELECT 1 FROM "user_cards" AS "owned" WHERE "owned"."user_id" = ${userId} AND "owned"."card_id" = "cards"."id")`,
  );

/** One card ID of `rarity`: a lacking one if any is left, else any visible one. */
async function drawFusedCard(
  tx: Transaction,
  userId: string,
  collectionId: number,
  rarity: Rarity,
  random: RandomInt,
): Promise<number> {
  const visible = and(eq(cards.collectionId, collectionId), eq(cards.rarity, rarity), isNull(cards.hiddenReason));
  for (const where of [lackingCards(userId, collectionId, rarity), visible]) {
    const [{ total }] = await tx.select({ total: count() }).from(cards).where(where);
    if (total === 0) continue;
    const [card] = await tx
      .select({ id: cards.id })
      .from(cards)
      .where(where)
      .orderBy(asc(cards.id))
      .limit(1)
      .offset(random(total));
    if (card) return card.id;
  }
  throw new GameError('fusionClosed');
}

export interface Fusion {
  fusionId: number;
  cardId: number;
  /** The rarity of the copies given; the card is of the rarity above. */
  rarity: Rarity;
  isNew: boolean;
  /** The card was on the player's wishlist. */
  wished: boolean;
  copies: number;
  /** A request with the same idempotency key had already fused. */
  repeated: boolean;
  achievements: AwardedAchievement[];
}

/**
 * Fuses spare copies of `rarity` into one card of the rarity above, in one
 * transaction holding the player's cards of both rarities (in card order, the
 * lock order of holds.ts): takes the copies (pickConsumed()), draws the card,
 * adds it (taking it off the wishlist), records the fusion and grants the
 * achievements. A second request with the same key gets the first one's fusion.
 */
export async function fuseDuplicates(
  database: Database,
  input: { userId: string; collectionId: number; rarity: Rarity; idempotencyKey: string; now: Date; random?: RandomInt },
): Promise<Fusion> {
  const { userId, collectionId, rarity, idempotencyKey, now, random = secureRandom } = input;
  return database.transaction(async (tx) => {
    const target = fusionTarget(rarity);
    const cost = (await getFusionCosts(tx, collectionId))[rarity];
    if (!target || !cost) throw new GameError('fusionClosed');

    // A concurrent request with the same key waits here, then finds the fusion below
    const owned = await tx
      .select({ cardId: userCards.cardId, quantity: userCards.quantity, rarity: cards.rarity, hidden: cards.hiddenReason })
      .from(userCards)
      .innerJoin(cards, eq(cards.id, userCards.cardId))
      .where(and(eq(userCards.userId, userId), eq(userCards.collectionId, collectionId), inArray(cards.rarity, [rarity, target])))
      .orderBy(asc(userCards.cardId))
      .for('update', { of: userCards });

    const [previous] = await tx
      .select({ id: fusions.id, cardId: fusions.cardId, isNew: fusions.isNew, consumed: fusions.consumed })
      .from(fusions)
      .where(and(eq(fusions.userId, userId), eq(fusions.idempotencyKey, idempotencyKey)));
    if (previous) {
      const given = previous.consumed as { copies: number }[];
      return {
        fusionId: previous.id,
        cardId: previous.cardId,
        rarity,
        isNew: previous.isNew,
        wished: false,
        copies: given.reduce((sum, entry) => sum + entry.copies, 0),
        repeated: true,
        achievements: [],
      };
    }

    // Visible cards only, like the resale: a hidden card's copies stay as they are
    const sources = owned.filter((row) => row.rarity === rarity && row.hidden === null && row.quantity > 1);
    const reserved = await reservedCopies(tx, userId, now, sources.map((row) => row.cardId));
    const consumed = pickConsumed(
      sources.map((row) => ({ cardId: row.cardId, spare: spareCopies(row.quantity, reserved.get(row.cardId) ?? 0) })),
      cost,
    );
    if (!consumed) throw new GameError('notEnoughDuplicates');

    const cardId = await drawFusedCard(tx, userId, collectionId, target, random);
    const isNew = !owned.some((row) => row.cardId === cardId);
    for (const entry of consumed) {
      await tx
        .update(userCards)
        .set({ quantity: sql`${userCards.quantity} - ${entry.copies}` })
        .where(and(eq(userCards.userId, userId), eq(userCards.cardId, entry.cardId)));
    }
    await tx
      .insert(userCards)
      .values({ userId, collectionId, cardId, quantity: 1, firstObtainedAt: now })
      .onConflictDoUpdate({
        target: [userCards.userId, userCards.cardId],
        set: { quantity: sql.raw('"user_cards"."quantity" + excluded."quantity"') },
      });
    const wished = await fulfilWishes(tx, userId, [cardId]);
    const [fusion] = await tx
      .insert(fusions)
      .values({ userId, collectionId, rarity, cardId, isNew, consumed, idempotencyKey, createdAt: now })
      .returning({ id: fusions.id });

    return {
      fusionId: fusion.id,
      cardId,
      rarity,
      isNew,
      wished: wished.has(cardId),
      copies: cost,
      repeated: false,
      achievements: await awardAchievements(tx, userId, collectionId, now),
    };
  });
}

export interface FusionOption {
  rarity: Rarity;
  target: Rarity;
  /** Copies one fusion takes. */
  cost: number;
  /** Spare copies of this rarity the player may give. */
  spare: number;
  /** Visible cards of the target rarity the player lacks. */
  lacking: number;
}

/** Each rarity that can be fused, with what the player has to give and what they lack above it. */
export async function fusionOptions(userId: string, collectionId: number, now: Date): Promise<FusionOption[]> {
  const [costs, duplicates, reserved, lacking] = await Promise.all([
    getFusionCosts(db, collectionId),
    db
      .select({ cardId: userCards.cardId, quantity: userCards.quantity, rarity: cards.rarity })
      .from(userCards)
      .innerJoin(cards, eq(cards.id, userCards.cardId))
      .where(
        and(
          eq(userCards.userId, userId),
          eq(userCards.collectionId, collectionId),
          gt(userCards.quantity, 1),
          isNull(cards.hiddenReason),
        ),
      ),
    reservedCopies(db, userId, now),
    Promise.all(
      RARITIES.map(async (rarity) => {
        const [{ total }] = await db
          .select({ total: count() })
          .from(cards)
          .where(lackingCards(userId, collectionId, rarity));
        return [rarity, total] as const;
      }),
    ).then((entries) => new Map(entries)),
  ]);
  const spare = new Map<Rarity, number>();
  for (const row of duplicates) {
    spare.set(row.rarity, (spare.get(row.rarity) ?? 0) + spareCopies(row.quantity, reserved.get(row.cardId) ?? 0));
  }
  // Commonest first: the order the player climbs
  return [...RARITIES].reverse().flatMap((rarity) => {
    const target = fusionTarget(rarity);
    const cost = costs[rarity];
    if (!target || !cost) return [];
    return [{ rarity, target, cost, spare: spare.get(rarity) ?? 0, lacking: lacking.get(target) ?? 0 }];
  });
}

/** One of the player's fusions, for the page that shows its card. */
export async function getFusion(userId: string, fusionId: number) {
  const [fusion] = await db
    .select({ id: fusions.id, cardId: fusions.cardId, rarity: fusions.rarity, isNew: fusions.isNew })
    .from(fusions)
    .where(and(eq(fusions.id, fusionId), eq(fusions.userId, userId)));
  return fusion ?? null;
}

/** The player's fusions, newest first, for the account export. */
export async function playerFusions(userId: string) {
  return db
    .select({
      rarity: fusions.rarity,
      card: cards.wikidataId,
      name: cards.name,
      isNew: fusions.isNew,
      consumed: fusions.consumed,
      fusedAt: fusions.createdAt,
    })
    .from(fusions)
    .innerJoin(cards, eq(cards.id, fusions.cardId))
    .where(eq(fusions.userId, userId))
    .orderBy(desc(fusions.createdAt));
}
