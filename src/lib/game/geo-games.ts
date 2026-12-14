import { and, asc, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { type Database, db, type Transaction } from '@/db';
import { commonsFileUrl } from '@/lib/catalog/cards';
import { cards, dailyGeoRounds, geoGuesses } from '@/db/schema';
import { FRANCE } from '@/lib/map/departments';
import { distanceMetres } from '@/lib/map/geo';
import type { Rarity } from '@/lib/rarity';
import { addCoins } from './coins';
import { type RandomInt, secureRandom } from './draw';
import { GameError } from './game-error';
import { geoCoins, geoScore, validPoint } from './geo-game';
import { MINIGAME_RARITIES } from './minigame-cards';
import { openPractice, sealPractice } from './practice-token';
import { getGameRules } from './rules';
import { roundDeadline, roundExpired, roundRemainingMs } from './round-clock';
import { parisDay } from './streak';

// "Où est-ce ?" (decided on 2026-12-08): each Paris day, game_rules.
// geo_rounds_per_day photos of monuments, the same for every player, drawn on
// the day's first read among the visible cards of
// MINIGAME_RARITIES with a photo and a point in a
// department the map draws (the metropolitan ones and the five overseas). The
// player places each on the map of France, one after the other, within
// game_rules.minigame_round_seconds of its showing (decided on 2026-12-09:
// a photo whose time runs out scores 0); a guess
// scores up to 5,000 points by its distance (geo-game.ts), and the day's last
// one credits a coin per game_rules.geo_points_per_coin points. The point
// placed is a guess on the map, never the player's position. The practice
// rounds are any such card, as often as wished, and pay nothing.

type Executor = Database | Transaction;

/** Days a card waits before it comes back in a day's game, as long as others are left. */
const GEO_REPEAT_DAYS = 90;

const MAPPED = [...FRANCE.metro.departments, ...FRANCE.overseas].map((department) => department.code);

const playable = (collectionId: number) =>
  and(
    eq(cards.collectionId, collectionId),
    isNull(cards.hiddenReason),
    inArray(cards.rarity, MINIGAME_RARITIES),
    isNotNull(cards.photoImage),
    isNotNull(cards.latitude),
    isNotNull(cards.longitude),
    inArray(cards.departmentCode, MAPPED),
  );

/** `count` different playable cards, avoiding the given ones while others are left. */
async function drawPlayable(executor: Executor, collectionId: number, count: number, avoid: number[], random: RandomInt) {
  const picked: number[] = [];
  while (picked.length < count) {
    const exclude = [...avoid, ...picked];
    let where = and(playable(collectionId), exclude.length > 0 ? notInArray(cards.id, exclude) : undefined);
    let [{ total }] = await executor.select({ total: sql<number>`count(*)::int` }).from(cards).where(where);
    if (total === 0 && avoid.length > 0) {
      // Every card was played lately: only the day's own picks are avoided
      where = and(playable(collectionId), picked.length > 0 ? notInArray(cards.id, picked) : undefined);
      [{ total }] = await executor.select({ total: sql<number>`count(*)::int` }).from(cards).where(where);
    }
    if (total === 0) break;
    const [card] = await executor.select({ id: cards.id }).from(cards).where(where).orderBy(asc(cards.id)).limit(1).offset(random(total));
    if (!card) break;
    picked.push(card.id);
  }
  return picked;
}

async function readRounds(executor: Executor, collectionId: number, day: string) {
  return executor
    .select({ position: dailyGeoRounds.position, cardId: dailyGeoRounds.cardId })
    .from(dailyGeoRounds)
    .where(and(eq(dailyGeoRounds.collectionId, collectionId), eq(dailyGeoRounds.day, day)))
    .orderBy(asc(dailyGeoRounds.position));
}

/** The day's photos, drawn on its first read under a lock on the day; empty when no card can be played. */
export async function ensureGeoDay(
  database: Database,
  collectionId: number,
  day: string,
  random: RandomInt = secureRandom,
): Promise<{ position: number; cardId: number }[]> {
  const stored = await readRounds(database, collectionId, day);
  if (stored.length > 0) return stored;
  return database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`geo:${collectionId}:${day}`}, 0))`);
    const again = await readRounds(tx, collectionId, day);
    if (again.length > 0) return again;
    const rules = await getGameRules(tx, collectionId);
    const recent = await tx
      .selectDistinct({ cardId: dailyGeoRounds.cardId })
      .from(dailyGeoRounds)
      .where(and(eq(dailyGeoRounds.collectionId, collectionId), sql`${dailyGeoRounds.day} > ${day}::date - ${GEO_REPEAT_DAYS}::int`));
    const picked = await drawPlayable(tx, collectionId, rules.geoRoundsPerDay, recent.map((row) => row.cardId), random);
    if (picked.length === 0) return [];
    await tx.insert(dailyGeoRounds).values(picked.map((cardId, index) => ({ collectionId, day, position: index + 1, cardId })));
    return readRounds(tx, collectionId, day);
  });
}

export interface GeoAnswer {
  slug: string;
  name: string;
  rarity: Rarity;
  latitude: number;
  longitude: number;
  department: string | null;
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
  /** The photo's page on Wikimedia Commons. */
  commonsUrl: string | null;
}

const answerColumns = {
  id: cards.id,
  slug: cards.slug,
  name: cards.name,
  rarity: cards.rarity,
  latitude: sql<number>`${cards.latitude}`,
  longitude: sql<number>`${cards.longitude}`,
  department: cards.department,
  author: cards.photoAuthor,
  license: cards.photoLicense,
  licenseUrl: cards.photoLicenseUrl,
  commonsFile: cards.photoCommonsFile,
};

async function readAnswers(executor: Executor, ids: number[]) {
  if (ids.length === 0) return new Map<number, GeoAnswer>();
  const rows = await executor.select(answerColumns).from(cards).where(inArray(cards.id, ids));
  return new Map<number, GeoAnswer>(
    rows.map(({ id, commonsFile, ...answer }) => [id, { ...answer, commonsUrl: commonsFile ? commonsFileUrl(commonsFile) : null }]),
  );
}

export interface GeoRoundResult {
  position: number;
  /** Null when the photo's time ran out before a point was sent. */
  guess: { latitude: number; longitude: number } | null;
  distanceMetres: number | null;
  score: number;
  answer: GeoAnswer;
}

export interface GeoDayView {
  day: string;
  rounds: number;
  results: GeoRoundResult[];
  /** The photo to play now, from 1; null once all are placed. */
  next: number | null;
  /** Whether the next photo is shown and its clock runs; false while it waits for the player. */
  running: boolean;
  /** The milliseconds left on the running photo's clock. */
  remainingMs: number;
  /** The seconds a photo lasts. */
  seconds: number;
  total: number;
  /** Credited once the day's last photo is placed. */
  coins: number;
  pointsPerCoin: number;
}

interface GuessRow {
  position: number;
  latitude: number | null;
  longitude: number | null;
  distanceMetres: number | null;
  score: number;
  /** When the photo was shown: its clock runs from there. */
  createdAt: Date;
  finishedAt: Date | null;
}

async function playerGuesses(executor: Executor, userId: string, collectionId: number, day: string): Promise<GuessRow[]> {
  return executor
    .select({
      position: geoGuesses.position,
      latitude: geoGuesses.latitude,
      longitude: geoGuesses.longitude,
      distanceMetres: geoGuesses.distanceMetres,
      score: geoGuesses.score,
      createdAt: geoGuesses.createdAt,
      finishedAt: geoGuesses.finishedAt,
    })
    .from(geoGuesses)
    .where(and(eq(geoGuesses.userId, userId), eq(geoGuesses.collectionId, collectionId), eq(geoGuesses.day, day)))
    .orderBy(asc(geoGuesses.position));
}

const guessKey = (userId: string, collectionId: number, day: string, position: number) =>
  and(eq(geoGuesses.userId, userId), eq(geoGuesses.collectionId, collectionId), eq(geoGuesses.day, day), eq(geoGuesses.position, position));

const lockPlayerDay = (tx: Transaction, userId: string, collectionId: number, day: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`geo:${userId}:${collectionId}:${day}`}, 0))`);

/** A photo shown whose time ran out, not sent. */
const runOut = (row: GuessRow, seconds: number, now: Date) => row.finishedAt === null && roundExpired(row.createdAt, seconds, now);

/**
 * Finishes a photo, under the lock on the player's day: with the point sent,
 * or without (time run out) for 0. The day's last one credits the day's
 * coins (reason `geo_game`, referenced "<collection ID>:<day>").
 */
async function finishRound(
  tx: Transaction,
  input: {
    userId: string;
    collectionId: number;
    day: string;
    row: GuessRow;
    rows: GuessRow[];
    rounds: number;
    point: { latitude: number; longitude: number } | null;
    answer: GeoAnswer;
    finishedAt: Date;
    now: Date;
  },
) {
  const { userId, collectionId, day, row, rows, rounds, point, answer, finishedAt, now } = input;
  const distance = point ? Math.round(distanceMetres([point.latitude, point.longitude], [answer.latitude, answer.longitude])) : null;
  const score = distance === null ? 0 : geoScore(distance);
  await tx
    .update(geoGuesses)
    .set({ latitude: point?.latitude ?? null, longitude: point?.longitude ?? null, distanceMetres: distance, score, finishedAt })
    .where(guessKey(userId, collectionId, day, row.position));
  const finished = rows.filter((other) => other.position !== row.position && other.finishedAt !== null);
  const last = finished.length + 1 >= rounds;
  let coins = 0;
  if (last) {
    const total = finished.reduce((sum, other) => sum + other.score, score);
    coins = geoCoins(total, (await getGameRules(tx, collectionId)).geoPointsPerCoin);
    if (coins > 0) {
      await addCoins(tx, {
        userId,
        collectionId,
        amount: coins,
        reason: 'geo_game',
        reference: `${collectionId}:${day}`,
        details: { day, points: total },
        now,
      });
    }
  }
  const result: GeoRoundResult = { position: row.position, guess: point, distanceMetres: distance, score, answer };
  return { ...result, coins, last };
}

/** Records the photo of the player's day whose time ran out unsent, under the lock on the day. */
async function settleRunOut(tx: Transaction, userId: string, collectionId: number, day: string, seconds: number, now: Date) {
  const rows = await playerGuesses(tx, userId, collectionId, day);
  const late = rows.find((row) => runOut(row, seconds, now));
  if (!late) return rows;
  const rounds = await readRounds(tx, collectionId, day);
  const cardId = rounds.find((round) => round.position === late.position)!.cardId;
  const answer = (await readAnswers(tx, [cardId])).get(cardId)!;
  await finishRound(tx, {
    userId,
    collectionId,
    day,
    row: late,
    rows,
    rounds: rounds.length,
    point: null,
    answer,
    finishedAt: roundDeadline(late.createdAt, seconds),
    now,
  });
  return playerGuesses(tx, userId, collectionId, day);
}

/** Today's game as the player stands with it, a photo run out of time recorded; null when no card can be played. */
export async function getGeoDayView(userId: string, collectionId: number, now: Date): Promise<GeoDayView | null> {
  const day = parisDay(now);
  const [rounds, rules, read] = await Promise.all([
    ensureGeoDay(db, collectionId, day),
    getGameRules(db, collectionId),
    playerGuesses(db, userId, collectionId, day),
  ]);
  if (rounds.length === 0) return null;
  const seconds = rules.minigameRoundSeconds;
  let guesses = read;
  if (guesses.some((row) => runOut(row, seconds, now))) {
    guesses = await db.transaction(async (tx) => {
      await lockPlayerDay(tx, userId, collectionId, day);
      return settleRunOut(tx, userId, collectionId, day, seconds, now);
    });
  }
  const byPosition = new Map(rounds.map((round) => [round.position, round.cardId]));
  const finished = guesses.filter((guess) => guess.finishedAt !== null);
  const current = guesses.find((guess) => guess.finishedAt === null) ?? null;
  const answers = await readAnswers(db, finished.map((guess) => byPosition.get(guess.position)!).filter(Boolean));
  const results = finished.map((guess) => ({
    position: guess.position,
    guess: guess.latitude !== null && guess.longitude !== null ? { latitude: guess.latitude, longitude: guess.longitude } : null,
    distanceMetres: guess.distanceMetres,
    score: guess.score,
    answer: answers.get(byPosition.get(guess.position)!)!,
  }));
  const total = results.reduce((sum, result) => sum + result.score, 0);
  const done = results.length >= rounds.length;
  return {
    day,
    rounds: rounds.length,
    results,
    next: done ? null : results.length + 1,
    running: current !== null,
    remainingMs: current ? roundRemainingMs(current.createdAt, seconds, now) : 0,
    seconds,
    total,
    coins: done ? geoCoins(total, rules.geoPointsPerCoin) : 0,
    pointsPerCoin: rules.geoPointsPerCoin,
  };
}

/** Whether the player played all of today's photos, the last one's time run out included: what the home counts. */
export async function geoDayDone(userId: string, collectionId: number, now: Date): Promise<boolean> {
  const day = parisDay(now);
  const [[rounds], guesses, rules] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(dailyGeoRounds)
      .where(and(eq(dailyGeoRounds.collectionId, collectionId), eq(dailyGeoRounds.day, day))),
    playerGuesses(db, userId, collectionId, day),
    getGameRules(db, collectionId),
  ]);
  const played = guesses.filter((row) => row.finishedAt !== null || runOut(row, rules.minigameRoundSeconds, now)).length;
  return rounds.count > 0 && played >= rounds.count;
}

/**
 * Shows today's next photo: its clock runs from now. The photos come in
 * order, one at a time; showing the one already running changes nothing.
 */
export async function startGeoRound(
  database: Database,
  input: { userId: string; collectionId: number; day: string; position: number; now: Date },
): Promise<void> {
  const { userId, collectionId, day, position, now } = input;
  if (day !== parisDay(now)) throw new GameError('geoOver');
  const rounds = await ensureGeoDay(database, collectionId, day);
  if (!rounds.some((round) => round.position === position)) throw new GameError('geoRound');
  const { minigameRoundSeconds: seconds } = await getGameRules(database, collectionId);
  await database.transaction(async (tx) => {
    await lockPlayerDay(tx, userId, collectionId, day);
    const rows = await settleRunOut(tx, userId, collectionId, day, seconds, now);
    if (rows.some((row) => row.position === position)) return;
    if (rows.some((row) => row.finishedAt === null) || position !== rows.length + 1) throw new GameError('geoRound');
    await tx.insert(geoGuesses).values({ userId, collectionId, day, position, score: 0, createdAt: now });
  });
}

/**
 * Sends the point placed for today's running photo, or none when its time ran
 * out (null), under a lock on the player's day. A point arriving after the
 * photo's clock (and its grace) counts as none. A photo is finished once (a
 * form sent twice changes nothing); the last one credits the day's coins.
 */
export async function guessGeo(
  database: Database,
  input: { userId: string; collectionId: number; day: string; position: number; point: { latitude: number; longitude: number } | null; now: Date },
): Promise<GeoRoundResult & { coins: number; last: boolean; late: boolean }> {
  const { userId, collectionId, day, position, now } = input;
  if (day !== parisDay(now)) throw new GameError('geoOver');
  if (input.point && !validPoint(input.point.latitude, input.point.longitude)) throw new GameError('geoRound');
  return database.transaction(async (tx) => {
    await lockPlayerDay(tx, userId, collectionId, day);
    // One query at a time: a transaction holds one connection
    const rounds = await readRounds(tx, collectionId, day);
    const rows = await playerGuesses(tx, userId, collectionId, day);
    const rules = await getGameRules(tx, collectionId);
    const round = rounds.find((entry) => entry.position === position);
    if (!round) throw new GameError('geoRound');
    const row = rows.find((entry) => entry.position === position);
    if (!row) throw new GameError('geoNotStarted');
    const answer = (await readAnswers(tx, [round.cardId])).get(round.cardId)!;
    if (row.finishedAt) {
      const guess = row.latitude !== null && row.longitude !== null ? { latitude: row.latitude, longitude: row.longitude } : null;
      const last = rows.every((entry) => entry.finishedAt !== null) && rows.length >= rounds.length;
      return { position, guess, distanceMetres: row.distanceMetres, score: row.score, answer, coins: 0, last, late: false };
    }
    const late = roundExpired(row.createdAt, rules.minigameRoundSeconds, now);
    const outcome = await finishRound(tx, {
      userId,
      collectionId,
      day,
      row,
      rows,
      rounds: rounds.length,
      point: late ? null : input.point,
      answer,
      finishedAt: late ? roundDeadline(row.createdAt, rules.minigameRoundSeconds) : now,
      now,
    });
    return { ...outcome, late };
  });
}

/** The photo of one of today's rounds, once it is shown: the photo route shows none ahead of its clock. */
export async function geoRoundPhoto(userId: string, collectionId: number, day: string, position: number): Promise<string | null> {
  const [round] = await db
    .select({ image: cards.photoImage })
    .from(dailyGeoRounds)
    .innerJoin(geoGuesses, and(eq(geoGuesses.collectionId, dailyGeoRounds.collectionId), eq(geoGuesses.day, dailyGeoRounds.day), eq(geoGuesses.position, dailyGeoRounds.position), eq(geoGuesses.userId, userId)))
    .innerJoin(cards, eq(cards.id, dailyGeoRounds.cardId))
    .where(and(eq(dailyGeoRounds.collectionId, collectionId), eq(dailyGeoRounds.day, day), eq(dailyGeoRounds.position, position)));
  return round?.image ?? null;
}

/** The player's daily games, for the account export. */
export async function playerGeoGames(userId: string) {
  return db
    .select({
      day: geoGuesses.day,
      position: geoGuesses.position,
      latitude: geoGuesses.latitude,
      longitude: geoGuesses.longitude,
      distanceMetres: geoGuesses.distanceMetres,
      score: geoGuesses.score,
    })
    .from(geoGuesses)
    .where(eq(geoGuesses.userId, userId))
    .orderBy(asc(geoGuesses.day), asc(geoGuesses.position));
}

// Practice

interface PracticeGeo {
  c: number;
}

/** A practice round: any playable card, sealed in a token. Null when none can be played. */
export async function newPracticeGeo(collectionId: number, now: Date, random: RandomInt = secureRandom): Promise<string | null> {
  const [cardId] = await drawPlayable(db, collectionId, 1, [], random);
  return cardId ? sealPractice<PracticeGeo>({ c: cardId }, now) : null;
}

/**
 * A practice guess's distance, points and monument, or the monument alone for
 * no point (its time ran out: the page keeps a practice round's clock); null
 * for a token altered or expired.
 */
export async function checkPracticeGeo(
  token: string,
  point: { latitude: number; longitude: number } | null,
  now: Date,
): Promise<Omit<GeoRoundResult, 'position'> | null> {
  const round = openPractice<PracticeGeo>(token, now);
  if (!round || (point && !validPoint(point.latitude, point.longitude))) return null;
  const answer = (await readAnswers(db, [round.c])).get(round.c);
  if (!answer) return null;
  if (!point) return { guess: null, distanceMetres: null, score: 0, answer };
  const distance = Math.round(distanceMetres([point.latitude, point.longitude], [answer.latitude, answer.longitude]));
  return { guess: point, distanceMetres: distance, score: geoScore(distance), answer };
}

/** The image of a practice round. */
export async function practiceGeoPhoto(token: string, now: Date): Promise<string | null> {
  const round = openPractice<PracticeGeo>(token, now);
  if (!round) return null;
  const [card] = await db.select({ image: cards.photoImage }).from(cards).where(eq(cards.id, round.c));
  return card?.image ?? null;
}
