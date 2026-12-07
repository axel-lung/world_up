import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { cards, coinLedger, fusionCosts, fusions, userCards, wishlistItems } from '@/db/schema';
import { testCard } from '@/lib/catalog/testing';
import { createAuction } from './auctions';
import { fuseDuplicates, fusionOptions, playerFusions } from './fusions';
import { GameError } from './game-error';
import { createTestCollection, createTestPlayer, deleteTestData, type TestCollection } from './testing';

// Commons Q1 to Q3, uncommons Q10 and Q11, a hidden uncommon Q12, a
// legendary Q20. A fusion takes 3 commons; nothing fuses the uncommons.
const t0 = new Date('2026-12-07T12:00:00Z');
const ODDS = { legendary: 0, ultra: 0, super: 0, rare: 0, uncommon: 0, common: 1_000_000 };

let collection: TestCollection;
const players: string[] = [];
const ids = new Map<string, number>();
const card = (q: string) => ids.get(q)!;

beforeAll(async () => {
  collection = await createTestCollection(
    [
      testCard(1),
      testCard(2),
      testCard(3),
      testCard(10, { rarity: 'uncommon' }),
      testCard(11, { rarity: 'uncommon' }),
      testCard(12, { rarity: 'uncommon', memorial: true, hidden_reason: 'memorial' }),
      testCard(20, { rarity: 'legendary' }),
    ],
    { odds: ODDS },
  );
  for (const row of await db
    .select({ id: cards.id, wikidataId: cards.wikidataId })
    .from(cards)
    .where(eq(cards.collectionId, collection.id))) {
    ids.set(row.wikidataId, row.id);
  }
  await db.insert(fusionCosts).values({ collectionId: collection.id, rarity: 'common', copies: 3 });
});

afterAll(async () => {
  await deleteTestData([collection.id], players);
});

async function newPlayer(copies: Record<string, number>) {
  const id = await createTestPlayer();
  players.push(id);
  await db.insert(userCards).values(
    Object.entries(copies).map(([q, quantity]) => ({
      userId: id,
      collectionId: collection.id,
      cardId: card(q),
      quantity,
      firstObtainedAt: t0,
    })),
  );
  return id;
}

async function copiesOf(userId: string) {
  const rows = await db
    .select({ cardId: userCards.cardId, quantity: userCards.quantity })
    .from(userCards)
    .where(eq(userCards.userId, userId));
  const byQ = new Map([...ids].map(([q, id]) => [id, q]));
  return Object.fromEntries(rows.map((row) => [byQ.get(row.cardId)!, row.quantity]));
}

const fuse = (userId: string, options: { rarity?: 'common' | 'uncommon' | 'legendary'; key?: string; random?: (max: number) => number } = {}) =>
  fuseDuplicates(db, {
    userId,
    collectionId: collection.id,
    rarity: options.rarity ?? 'common',
    idempotencyKey: options.key ?? randomUUID(),
    now: t0,
    random: options.random,
  });

describe('fuseDuplicates', () => {
  it('gives a visible card of the rarity above, taking the copies from the most spare first', async () => {
    const player = await newPlayer({ Q1: 4, Q2: 2 });
    const fusion = await fuse(player);
    expect([card('Q10'), card('Q11')]).toContain(fusion.cardId);
    expect(fusion).toMatchObject({ isNew: true, copies: 3, repeated: false });
    const after = await copiesOf(player);
    // Q1 gave its 3 spare copies, Q2 kept its 2
    expect(after).toMatchObject({ Q1: 1, Q2: 2 });
    expect(Object.values(after).reduce((a, b) => a + b, 0)).toBe(4);
    expect(await playerFusions(player)).toHaveLength(1);
  });

  it('draws among the cards the player lacks', async () => {
    const player = await newPlayer({ Q1: 4, Q10: 1 });
    // The first card, whatever the draw: Q11 is the only one lacking
    const fusion = await fuse(player, { random: () => 0 });
    expect(fusion.cardId).toBe(card('Q11'));
    expect(fusion.isNew).toBe(true);
  });

  it('gives one more copy once nothing is lacking', async () => {
    const player = await newPlayer({ Q1: 4, Q10: 1, Q11: 1 });
    const fusion = await fuse(player);
    expect(fusion.isNew).toBe(false);
    const after = await copiesOf(player);
    expect(after.Q10 + after.Q11).toBe(3);
  });

  it('takes the card off the wishlist', async () => {
    const player = await newPlayer({ Q1: 4, Q10: 1 });
    await db.insert(wishlistItems).values({ userId: player, collectionId: collection.id, cardId: card('Q11'), createdAt: t0 });
    const fusion = await fuse(player, { random: () => 0 });
    expect(fusion.wished).toBe(true);
    expect(await db.select().from(wishlistItems).where(eq(wishlistItems.userId, player))).toEqual([]);
  });

  it('refuses without enough spare copies, and changes nothing', async () => {
    const player = await newPlayer({ Q1: 2, Q2: 2, Q3: 1 });
    await expect(fuse(player)).rejects.toEqual(new GameError('notEnoughDuplicates'));
    expect(await copiesOf(player)).toEqual({ Q1: 2, Q2: 2, Q3: 1 });
  });

  it('never gives a copy reserved by an auction', async () => {
    // Free, Q1 and Q2 would give 2 + 1 copies; two of Q1 on sale leave it 1
    const player = await newPlayer({ Q1: 3, Q2: 2 });
    for (let sale = 0; sale < 2; sale++) {
      await createAuction(db, {
        userId: player,
        collectionId: collection.id,
        cardId: card('Q1'),
        startPrice: 2,
        buyoutPrice: null,
        durationHours: 24,
        idempotencyKey: randomUUID(),
        now: t0,
      });
    }
    const [option] = await fusionOptions(player, collection.id, t0);
    expect(option).toMatchObject({ rarity: 'common', cost: 3, spare: 2 });
    await expect(fuse(player)).rejects.toEqual(new GameError('notEnoughDuplicates'));
  });

  it('fuses once for a form sent twice', async () => {
    const player = await newPlayer({ Q1: 7 });
    const key = randomUUID();
    const [first, second] = await Promise.all([fuse(player, { key }), fuse(player, { key })]);
    expect(first.fusionId).toBe(second.fusionId);
    expect([first.repeated, second.repeated].sort()).toEqual([false, true]);
    expect((await copiesOf(player)).Q1).toBe(4);
    expect(await db.select().from(fusions).where(eq(fusions.userId, player))).toHaveLength(1);
  });

  it('refuses a rarity without a cost, and the rarest', async () => {
    const player = await newPlayer({ Q10: 5, Q20: 5 });
    await expect(fuse(player, { rarity: 'uncommon' })).rejects.toEqual(new GameError('fusionClosed'));
    await expect(fuse(player, { rarity: 'legendary' })).rejects.toEqual(new GameError('fusionClosed'));
  });

  it('pays no coins and spends none', async () => {
    const player = await newPlayer({ Q1: 4 });
    await fuse(player);
    const entries = await db
      .select()
      .from(coinLedger)
      .where(and(eq(coinLedger.userId, player), eq(coinLedger.reason, 'resale')));
    expect(entries).toEqual([]);
  });
});

describe('fusionOptions', () => {
  it('lists the rarities that fuse, with the spare copies and the cards lacking above', async () => {
    const player = await newPlayer({ Q1: 3, Q2: 1, Q10: 1 });
    expect(await fusionOptions(player, collection.id, t0)).toEqual([
      // Q12 is hidden: only Q11 is lacking
      { rarity: 'common', target: 'uncommon', cost: 3, spare: 2, lacking: 1 },
    ]);
  });
});
