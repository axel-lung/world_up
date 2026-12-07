import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/db';
import { challenges, coinLedger, packState, weeklyChallenges } from '@/db/schema';
import { testCard } from '@/lib/catalog/testing';
import { claimable, claimChallenge, ensureWeek, getPlayerChallenges, playerChallengeClaims } from './challenges';
import { GameError } from './game-error';
import { getReserve, openPack } from './packs';
import { createTestCollection, createTestPlayer, deleteTestData, type TestCollection } from './testing';

// The week of Monday 23 November 2026; t0 is its Wednesday. Two challenges a
// week from a catalogue of two kinds: 2 packs opened, and 2 days played.
const WEEK = '2026-11-23';
const t0 = new Date('2026-11-25T12:00:00Z');
const at = (days: number) => new Date(t0.getTime() + days * 86_400_000);
const ODDS = { legendary: 0, ultra: 0, super: 0, rare: 0, uncommon: 0, common: 1_000_000 };

let collection: TestCollection;
const players: string[] = [];

beforeAll(async () => {
  collection = await createTestCollection([testCard(1), testCard(2)], {
    odds: ODDS,
    rules: { challengesPerWeek: 2, challengeBonusPacks: 3, maxReserve: 10, signupPacks: 10 },
  });
  await db.insert(challenges).values([
    { collectionId: collection.id, code: 'packs-2', kind: 'packs_opened', threshold: 2, rewardCoins: 10 },
    { collectionId: collection.id, code: 'days-2', kind: 'days_played', threshold: 2, rewardCoins: 25 },
    { collectionId: collection.id, code: 'off', kind: 'fusions', threshold: 1, rewardCoins: 99, active: false },
  ]);
});

afterAll(async () => {
  await deleteTestData([collection.id], players);
});

async function newPlayer() {
  const id = await createTestPlayer();
  players.push(id);
  return id;
}

const open = (userId: string, now: Date) =>
  openPack(db, { userId, collectionId: collection.id, idempotencyKey: randomUUID(), now });

const claim = (userId: string, position: number, now: Date, week = WEEK) =>
  claimChallenge(db, { userId, collectionId: collection.id, week, position, now });

async function positionOf(kind: 'packs_opened' | 'days_played') {
  const [row] = await db
    .select({ position: weeklyChallenges.position })
    .from(weeklyChallenges)
    .where(and(eq(weeklyChallenges.collectionId, collection.id), eq(weeklyChallenges.week, WEEK), eq(weeklyChallenges.kind, kind)));
  return row.position;
}

describe('ensureWeek', () => {
  it('draws the active challenges once, the same for every reader', async () => {
    const [first, second] = await Promise.all([ensureWeek(db, collection.id, WEEK), ensureWeek(db, collection.id, WEEK)]);
    expect(first).toEqual(second);
    expect(first.map((c) => c.kind).sort()).toEqual(['days_played', 'packs_opened']);
  });

  it('keeps its terms when the catalogue changes', async () => {
    await db.update(challenges).set({ threshold: 50 }).where(eq(challenges.collectionId, collection.id));
    const week = await ensureWeek(db, collection.id, WEEK);
    expect(week.every((c) => c.threshold === 2)).toBe(true);
    await db.update(challenges).set({ threshold: 2 }).where(eq(challenges.collectionId, collection.id));
  });
});

describe('claimChallenge', () => {
  it('counts only what the player did that week', async () => {
    const player = await newPlayer();
    // The Sunday before, in Paris: last week
    await open(player, new Date('2026-11-22T22:30:00Z'));
    await open(player, t0);
    const view = await getPlayerChallenges(player, collection.id, t0);
    const packs = view.current.challenges.find((c) => c.kind === 'packs_opened')!;
    expect(packs).toMatchObject({ progress: 1, done: false, claimed: false });
    await expect(claim(player, packs.position, t0)).rejects.toEqual(new GameError('challengeNotDone'));
  });

  it('pays a challenge done once, and adds the bonus packs with the last one', async () => {
    const player = await newPlayer();
    await open(player, t0);
    await open(player, at(1));
    const now = at(1);
    expect(claimable(await getPlayerChallenges(player, collection.id, now))).toBe(2);

    const packsAt = await positionOf('packs_opened');
    const daysAt = await positionOf('days_played');
    expect(await claim(player, packsAt, now)).toEqual({ coins: 10, bonusPacks: 0, repeated: false });
    // A form sent twice pays once
    expect(await claim(player, packsAt, now)).toEqual({ coins: 0, bonusPacks: 0, repeated: true });

    const before = await getReserve(player, collection.id, now);
    expect(await claim(player, daysAt, now)).toEqual({ coins: 25, bonusPacks: 3, repeated: false });
    const after = await getReserve(player, collection.id, now);
    expect(after.packs).toBe(before.packs + 3);

    const ledger = await db
      .select({ amount: coinLedger.amount })
      .from(coinLedger)
      .where(and(eq(coinLedger.userId, player), eq(coinLedger.reason, 'challenge')));
    expect(ledger.map((entry) => entry.amount).sort()).toEqual([10, 25]);
    const view = await getPlayerChallenges(player, collection.id, now);
    expect(view.current.bonusClaimed).toBe(true);
    expect(await playerChallengeClaims(player)).toHaveLength(2);
  });

  it('adds the bonus packs beyond the reserve maximum', async () => {
    const player = await newPlayer();
    await open(player, t0);
    await open(player, at(1));
    // Full again by the weekend
    const now = at(3);
    await claim(player, await positionOf('packs_opened'), now);
    await claim(player, await positionOf('days_played'), now);
    const [row] = await db.select({ packs: packState.packs }).from(packState).where(eq(packState.userId, player));
    expect(row.packs).toBe(13);
  });

  it('can still be claimed the next week, not later', async () => {
    const player = await newPlayer();
    await open(player, t0);
    await open(player, at(1));
    const nextWeek = at(7);
    const view = await getPlayerChallenges(player, collection.id, nextWeek);
    expect(view.previous?.week).toBe(WEEK);
    expect(claimable(view)).toBe(2);
    expect((await claim(player, await positionOf('packs_opened'), nextWeek)).coins).toBe(10);
    await expect(claim(player, await positionOf('days_played'), at(14))).rejects.toEqual(new GameError('challengeOver'));
  });
});
