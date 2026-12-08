import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { cards, coinLedger, featuredWeeks, gameRules, packCards, packOpenings } from '@/db/schema';
import { testCard } from '@/lib/catalog/testing';
import { cancelFeaturedWeek, planFeaturedWeek, RulesError } from './admin';
import { rotationRegion } from './featured';
import { currentFeaturedWeek } from './featured-weeks';
import { GameError } from './game-error';
import { ensureGeoDay, geoRoundPhoto, getGeoDayView, guessGeo } from './geo-games';
import { openPack } from './packs';
import { checkPracticeRiddle, ensureRiddle, getRiddleView, guessRiddle, newPracticeRiddle, riddlePhoto } from './riddles';
import { createTestCollection, createTestPlayer, deleteTestData, type TestCollection } from './testing';

// Featured packs and the two daily mini-games (decided on 2026-12-08). Six
// commons: three in the Loir-et-Cher, three in the Finistère.
const ODDS = { legendary: 0, ultra: 0, super: 0, rare: 0, uncommon: 0, common: 1_000_000 };
const LOIRE = [1, 2, 3];
const BRITTANY = [4, 5, 6];
const brittany = (id: number) =>
  testCard(id, {
    department_code: '29',
    department: 'Finistère',
    region: 'Bretagne',
    coordinates: { lat: 48.39 + id / 100, lon: -4.48, precision: 31 },
    series: [],
  });

// Wednesday 25 November 2026, in the week of Monday the 23rd
const t0 = new Date('2026-11-25T12:00:00Z');
const DAY = '2026-11-25';
const at = (days: number) => new Date(t0.getTime() + days * 86_400_000);

let collection: TestCollection;
const players: string[] = [];
let cardIds: Map<string, number>;

async function newPlayer() {
  const id = await createTestPlayer();
  players.push(id);
  return id;
}

beforeAll(async () => {
  collection = await createTestCollection([...LOIRE.map((id) => testCard(id)), ...BRITTANY.map(brittany)], {
    odds: ODDS,
    rules: { geoRoundsPerDay: 3, geoPointsPerCoin: 1000, riddleCoinsFirst: 20, riddleCoinsSecond: 10, riddleCoinsThird: 5 },
  });
  const rows = await db.select({ id: cards.id, slug: cards.slug }).from(cards).where(eq(cards.collectionId, collection.id));
  cardIds = new Map(rows.map((row) => [row.slug, row.id]));
});

afterAll(async () => {
  await deleteTestData([collection.id], players);
});

const idOf = (n: number) => cardIds.get(`monument-${n}`)!;

async function openedCards(userId: string, now: Date) {
  const opened = await openPack(db, { userId, collectionId: collection.id, idempotencyKey: randomUUID(), now });
  const rows = await db
    .select({ cardId: packCards.cardId })
    .from(packCards)
    .innerJoin(packOpenings, eq(packOpenings.id, packCards.openingId))
    .where(eq(packOpenings.id, opened.openingId));
  return rows.map((row) => row.cardId);
}

describe('featured packs', () => {
  it('feature nothing while the rotation is stopped and nothing is planned', async () => {
    expect(await currentFeaturedWeek(collection.id, t0)).toBeNull();
  });

  it('plan only a week that hasn’t begun, with monuments in it', async () => {
    const admin = await newPlayer();
    const plan = { kind: 'region' as const, value: 'Bretagne', sharePerMillion: 1_000_000 };
    await expect(planFeaturedWeek(db, admin, collection.id, { ...plan, week: '2026-11-23' }, t0)).rejects.toThrow(RulesError);
    await expect(planFeaturedWeek(db, admin, collection.id, { ...plan, week: '2026-11-24' }, t0)).rejects.toThrow(RulesError);
    await expect(
      planFeaturedWeek(db, admin, collection.id, { kind: 'region', value: 'Corse', sharePerMillion: 1, week: '2026-11-30' }, t0),
    ).rejects.toThrow(RulesError);
    await planFeaturedWeek(db, admin, collection.id, { ...plan, week: '2026-11-30' }, t0);
    // Planned again: changed, not added
    await planFeaturedWeek(db, admin, collection.id, { ...plan, week: '2026-11-30' }, t0);
    // And a week given back to the rotation
    await planFeaturedWeek(db, admin, collection.id, { ...plan, week: '2026-12-21' }, t0);
    await cancelFeaturedWeek(db, admin, collection.id, '2026-12-21', t0);
    const weeks = await db.select().from(featuredWeeks).where(eq(featuredWeeks.collectionId, collection.id));
    expect(weeks.map((week) => week.week)).toEqual(['2026-11-30']);
  });

  it('draw every card of a week at 100 % among its featured monuments', async () => {
    const player = await newPlayer();
    const drawn = [...(await openedCards(player, at(6))), ...(await openedCards(player, at(6)))];
    expect(drawn.every((id) => BRITTANY.map(idOf).includes(id))).toBe(true);
  });

  it('turn the rotation over the regions on a week’s first read, then keep it', async () => {
    await db.update(gameRules).set({ featuredSharePerMillion: 1_000_000 }).where(eq(gameRules.collectionId, collection.id));
    const week = await currentFeaturedWeek(collection.id, at(13));
    const region = rotationRegion(['Bretagne', 'Centre-Val de Loire'], '2026-12-07');
    expect(week).toMatchObject({ week: '2026-12-07', kind: 'region', value: region, planned: false });
    const ids = (region === 'Bretagne' ? BRITTANY : LOIRE).map(idOf);
    const player = await newPlayer();
    expect((await openedCards(player, at(13))).every((id) => ids.includes(id))).toBe(true);
    // A week begun keeps its share
    await db.update(gameRules).set({ featuredSharePerMillion: 0 }).where(eq(gameRules.collectionId, collection.id));
    expect(await currentFeaturedWeek(collection.id, at(14))).toMatchObject({ sharePerMillion: 1_000_000 });
  });
});

describe('the daily riddle', () => {
  beforeEach(() => vi.stubEnv('AUTH_SECRET', 'test-secret'));

  it('is drawn once a day, the same for everyone, with three wrong names', async () => {
    const [a, b] = await Promise.all([ensureRiddle(db, collection.id, DAY), ensureRiddle(db, collection.id, DAY)]);
    expect(a).toEqual(b);
    expect(a!.decoyIds).toHaveLength(3);
    expect(a!.decoyIds).not.toContain(a!.cardId);
  });

  it('widens with each wrong answer and pays by the try it is solved at, once', async () => {
    const player = await newPlayer();
    const riddle = (await ensureRiddle(db, collection.id, DAY))!;
    const view = (await getRiddleView(player, collection.id, t0))!;
    expect(view.choices).toHaveLength(4);
    expect(view.answer).toBeNull();
    expect(view.nextCoins).toBe(20);

    const guess = (cardId: number) => guessRiddle(db, { userId: player, collectionId: collection.id, day: DAY, cardId, now: t0 });
    expect(await guess(riddle.decoyIds[0])).toEqual({ correct: false, coins: 0 });
    // The same wrong answer counts once
    expect(await guess(riddle.decoyIds[0])).toEqual({ correct: false, coins: 0 });
    expect((await riddlePhoto(player, collection.id, DAY))!.step).toBe(1);
    expect(await guess(riddle.cardId)).toEqual({ correct: true, coins: 10 });
    expect(await guess(riddle.cardId)).toEqual({ correct: true, coins: 0 });

    const after = (await getRiddleView(player, collection.id, t0))!;
    expect(after).toMatchObject({ solved: true, coins: 10, step: 3 });
    expect(after.answer?.id).toBe(riddle.cardId);
    const entries = await db
      .select({ amount: coinLedger.amount })
      .from(coinLedger)
      .where(and(eq(coinLedger.userId, player), eq(coinLedger.reason, 'riddle')));
    expect(entries).toEqual([{ amount: 10 }]);
  });

  it('refuses a name not offered, and a day other than today', async () => {
    const player = await newPlayer();
    const riddle = (await ensureRiddle(db, collection.id, DAY))!;
    const offered = new Set([riddle.cardId, ...riddle.decoyIds]);
    const other = [...cardIds.values()].find((id) => !offered.has(id))!;
    await expect(guessRiddle(db, { userId: player, collectionId: collection.id, day: DAY, cardId: other, now: t0 })).rejects.toThrow(
      GameError,
    );
    await expect(
      guessRiddle(db, { userId: player, collectionId: collection.id, day: DAY, cardId: riddle.cardId, now: at(1) }),
    ).rejects.toThrow(GameError);
  });

  it('answers a practice riddle from its token alone', async () => {
    const round = (await newPracticeRiddle(collection.id, t0))!;
    const results = await Promise.all(round.choices.map((choice) => checkPracticeRiddle(round.token, choice.id, t0)));
    expect(results.filter((result) => result?.correct)).toHaveLength(1);
    // One character of the sealed body changed
    const middle = Math.floor(round.token.length / 2);
    const altered = round.token.slice(0, middle) + (round.token[middle] === 'A' ? 'B' : 'A') + round.token.slice(middle + 1);
    expect(await checkPracticeRiddle(altered, round.choices[0].id, t0)).toBeNull();
  });
});

describe('the daily map game', () => {
  it('draws different monuments once a day', async () => {
    const [a, b] = await Promise.all([ensureGeoDay(db, collection.id, DAY), ensureGeoDay(db, collection.id, DAY)]);
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
    expect(new Set(a.map((round) => round.cardId)).size).toBe(3);
  });

  it('takes the photos in order, once each, and pays the day’s points at the end', async () => {
    const player = await newPlayer();
    const rounds = await ensureGeoDay(db, collection.id, DAY);
    const guess = (position: number, latitude: number, longitude: number) =>
      guessGeo(db, { userId: player, collectionId: collection.id, day: DAY, position, latitude, longitude, now: t0 });

    expect(await geoRoundPhoto(player, collection.id, DAY, 2)).toBeNull();
    await expect(guess(2, 48, 2)).rejects.toThrow(GameError);

    // Right on the monument: the maximum
    const points = await db
      .select({ id: cards.id, latitude: cards.latitude, longitude: cards.longitude })
      .from(cards)
      .where(inArray(cards.id, rounds.map((round) => round.cardId)));
    const point = (position: number) => points.find((card) => card.id === rounds[position - 1].cardId)!;
    const first = await guess(1, point(1).latitude!, point(1).longitude!);
    expect(first).toMatchObject({ score: 5000, distanceMetres: 0, last: false, coins: 0 });
    // The same photo sent again changes nothing
    expect(await guess(1, 40, 0)).toMatchObject({ score: 5000 });
    expect(await geoRoundPhoto(player, collection.id, DAY, 2)).not.toBeNull();

    await guess(2, point(2).latitude!, point(2).longitude!);
    // Far off: Marseille
    const last = await guess(3, 43.3, 5.37);
    expect(last.last).toBe(true);
    expect(last.score).toBeLessThan(100);
    expect(last.coins).toBe(Math.floor((10_000 + last.score) / 1000));

    const view = (await getGeoDayView(player, collection.id, t0))!;
    expect(view).toMatchObject({ next: null, rounds: 3, coins: last.coins });
    const entries = await db
      .select({ amount: coinLedger.amount })
      .from(coinLedger)
      .where(and(eq(coinLedger.userId, player), eq(coinLedger.reason, 'geo_game')));
    expect(entries).toEqual([{ amount: last.coins }]);
  });
});
