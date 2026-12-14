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
import {
  checkPracticeGeo,
  ensureGeoDay,
  geoDayDone,
  geoRoundPhoto,
  getGeoDayView,
  guessGeo,
  newPracticeGeo,
  startGeoRound,
} from './geo-games';
import { openPack } from './packs';
import {
  checkPracticeRiddle,
  ensureRiddle,
  getRiddleView,
  guessRiddle,
  newPracticeRiddle,
  riddleDone,
  riddlePhoto,
  startRiddle,
} from './riddles';
import { createTestCollection, createTestPlayer, deleteTestData, type TestCollection } from './testing';

// Featured packs and the two daily mini-games (decided on 2026-12-08). Six
// ultra rares, three in the Loir-et-Cher and three in the Finistère, then
// three supers the games never show.
const ODDS = { legendary: 0, ultra: 1_000_000, super: 0, rare: 0, uncommon: 0, common: 0 };
const LOIRE = [1, 2, 3];
const BRITTANY = [4, 5, 6];
const TOO_COMMON = [7, 8, 9];
const brittany = (id: number) =>
  testCard(id, {
    rarity: 'ultra',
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
  collection = await createTestCollection(
    [
      ...LOIRE.map((id) => testCard(id, { rarity: 'ultra' })),
      ...BRITTANY.map(brittany),
      ...TOO_COMMON.map((id) => testCard(id, { rarity: 'super' })),
    ],
    {
      odds: ODDS,
      rules: { geoRoundsPerDay: 3, geoPointsPerCoin: 1000, riddleCoinsFirst: 20, riddleCoinsSecond: 10, riddleCoinsThird: 5 },
    },
  );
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

describe('the cards the mini-games draw among', () => {
  it('are the legendary and ultra rare ones, the wrong names too', async () => {
    vi.stubEnv('AUTH_SECRET', 'test-secret');
    const famous = [...LOIRE, ...BRITTANY].map(idOf);
    // Every place a draw can fall on, the rarer cards' and the others'
    for (let place = 0; place < 9; place++) {
      const random = (max: number) => Math.min(place, max - 1);
      const riddle = (await newPracticeRiddle(collection.id, t0, random))!;
      expect(riddle.choices).toHaveLength(4);
      expect(riddle.choices.every((choice) => famous.includes(choice.id))).toBe(true);
      const geo = (await newPracticeGeo(collection.id, t0, random))!;
      const { answer } = (await checkPracticeGeo(geo, null, t0))!;
      expect(answer.rarity).toBe('ultra');
    }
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

  it('waits to be started, then widens with each wrong answer and pays by the try it is solved at, once', async () => {
    const player = await newPlayer();
    const riddle = (await ensureRiddle(db, collection.id, DAY))!;
    const view = (await getRiddleView(player, collection.id, t0))!;
    expect(view).toMatchObject({ status: 'ready', answer: null, nextCoins: 20, seconds: 30 });
    expect(view.choices).toHaveLength(4);
    const guess = (cardId: number | null, now = t0) => guessRiddle(db, { userId: player, collectionId: collection.id, day: DAY, cardId, now });
    // Not started: no answer, no photo
    await expect(guess(riddle.decoyIds[0])).rejects.toThrow(GameError);
    expect((await riddlePhoto(player, collection.id, DAY))!.shown).toBe(false);

    await startRiddle(db, { userId: player, collectionId: collection.id, day: DAY, now: t0 });
    expect((await getRiddleView(player, collection.id, at(10 / 86_400)))!).toMatchObject({ status: 'running', remainingMs: 20_000 });
    expect(await guess(riddle.decoyIds[0])).toEqual({ outcome: 'wrong', finished: false, coins: 0 });
    // The same wrong answer counts once
    expect(await guess(riddle.decoyIds[0])).toEqual({ outcome: 'wrong', finished: false, coins: 0 });
    expect(await riddlePhoto(player, collection.id, DAY)).toMatchObject({ step: 1, shown: true });
    expect(await guess(riddle.cardId)).toEqual({ outcome: 'right', finished: true, coins: 10 });
    expect(await guess(riddle.cardId)).toEqual({ outcome: 'over', finished: true, coins: 0 });

    const after = (await getRiddleView(player, collection.id, t0))!;
    expect(after).toMatchObject({ status: 'solved', solved: true, coins: 10, step: 3 });
    expect(after.answer?.id).toBe(riddle.cardId);
    expect(await riddleDone(player, collection.id, t0)).toBe(true);
    const entries = await db
      .select({ amount: coinLedger.amount })
      .from(coinLedger)
      .where(and(eq(coinLedger.userId, player), eq(coinLedger.reason, 'riddle')));
    expect(entries).toEqual([{ amount: 10 }]);
  });

  it('counts a step run out of time as a loss: at once from the page, on return otherwise, and loses at the fourth', async () => {
    const player = await newPlayer();
    const riddle = (await ensureRiddle(db, collection.id, DAY))!;
    const seconds = (s: number) => new Date(t0.getTime() + s * 1000);
    const guess = (cardId: number | null, now: Date) => guessRiddle(db, { userId: player, collectionId: collection.id, day: DAY, cardId, now });
    await startRiddle(db, { userId: player, collectionId: collection.id, day: DAY, now: t0 });

    // The page's clock reached zero: the next step runs at once
    expect(await guess(null, seconds(30))).toEqual({ outcome: 'timeout', finished: false, coins: 0 });
    expect(await getRiddleView(player, collection.id, seconds(31))).toMatchObject({ status: 'running', step: 1, nextCoins: 10 });
    // Within the grace an answer still counts
    expect(await guess(riddle.decoyIds[0], seconds(30 + 30 + 2))).toMatchObject({ outcome: 'wrong' });
    // The page went away: the step runs out, and the clock stops
    const away = (await getRiddleView(player, collection.id, seconds(62 + 40)))!;
    expect(away).toMatchObject({ status: 'paused', step: 3, timeouts: 2, nextCoins: 0 });
    expect((await riddlePhoto(player, collection.id, DAY))!.shown).toBe(false);
    expect(await riddleDone(player, collection.id, seconds(102))).toBe(false);
    // An answer then is too late
    expect(await guess(riddle.cardId, seconds(103))).toMatchObject({ outcome: 'timeout', finished: false });

    // Continued, the last step runs out too: lost, the monument shown, nothing paid
    await startRiddle(db, { userId: player, collectionId: collection.id, day: DAY, now: seconds(110) });
    expect(await riddleDone(player, collection.id, seconds(150))).toBe(true);
    const lost = (await getRiddleView(player, collection.id, seconds(150)))!;
    expect(lost).toMatchObject({ status: 'lost', solved: false, coins: 0, step: 3 });
    expect(lost.answer?.id).toBe(riddle.cardId);
    expect(await guess(riddle.cardId, seconds(151))).toMatchObject({ outcome: 'over', coins: 0 });
  });

  it('answers a practice riddle from its token alone', async () => {
    const round = (await newPracticeRiddle(collection.id, t0))!;
    const results = await Promise.all(round.choices.map((choice) => checkPracticeRiddle(round.token, choice.id, t0)));
    expect(results.filter((result) => result?.correct)).toHaveLength(1);
    // Given up: the monument, not right
    expect(await checkPracticeRiddle(round.token, null, t0)).toMatchObject({ correct: false, answer: { id: results.find((r) => r?.correct)!.answer!.id } });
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

  it('shows the photos in order against the clock, once each, and pays the day’s points at the end', async () => {
    const player = await newPlayer();
    const rounds = await ensureGeoDay(db, collection.id, DAY);
    const seconds = (s: number) => new Date(t0.getTime() + s * 1000);
    const start = (position: number, now: Date) => startGeoRound(db, { userId: player, collectionId: collection.id, day: DAY, position, now });
    const guess = (position: number, point: { latitude: number; longitude: number } | null, now: Date) =>
      guessGeo(db, { userId: player, collectionId: collection.id, day: DAY, position, point, now });

    expect(await getGeoDayView(player, collection.id, t0)).toMatchObject({ next: 1, running: false, seconds: 30 });
    // Neither a photo nor a guess before it is shown, nor out of order
    expect(await geoRoundPhoto(player, collection.id, DAY, 1)).toBeNull();
    await expect(guess(1, { latitude: 48, longitude: 2 }, t0)).rejects.toThrow(GameError);
    await expect(start(2, t0)).rejects.toThrow(GameError);

    // Right on the monument: the maximum
    const points = await db
      .select({ id: cards.id, latitude: cards.latitude, longitude: cards.longitude })
      .from(cards)
      .where(inArray(cards.id, rounds.map((round) => round.cardId)));
    const point = (position: number) => {
      const card = points.find((entry) => entry.id === rounds[position - 1].cardId)!;
      return { latitude: card.latitude!, longitude: card.longitude! };
    };
    await start(1, t0);
    expect(await geoRoundPhoto(player, collection.id, DAY, 1)).not.toBeNull();
    expect(await geoRoundPhoto(player, collection.id, DAY, 2)).toBeNull();
    expect(await getGeoDayView(player, collection.id, seconds(5))).toMatchObject({ next: 1, running: true, remainingMs: 25_000 });
    const first = await guess(1, point(1), seconds(10));
    expect(first).toMatchObject({ score: 5000, distanceMetres: 0, last: false, coins: 0, late: false });
    // The same photo sent again changes nothing
    expect(await guess(1, { latitude: 40, longitude: 0 }, seconds(11))).toMatchObject({ score: 5000 });

    // A point arriving past the clock and its grace counts as none
    await start(2, seconds(20));
    expect(await guess(2, point(2), seconds(20 + 34))).toMatchObject({ score: 0, guess: null, distanceMetres: null, late: true });

    // The last one left to run out while away: settled on return, the day paid
    await start(3, seconds(60));
    expect(await geoDayDone(player, collection.id, seconds(100))).toBe(true);
    const view = (await getGeoDayView(player, collection.id, seconds(100)))!;
    expect(view).toMatchObject({ next: null, rounds: 3, total: 5000, coins: 5 });
    expect(view.results[2]).toMatchObject({ guess: null, score: 0 });
    const entries = await db
      .select({ amount: coinLedger.amount })
      .from(coinLedger)
      .where(and(eq(coinLedger.userId, player), eq(coinLedger.reason, 'geo_game')));
    expect(entries).toEqual([{ amount: 5 }]);
  });
});
