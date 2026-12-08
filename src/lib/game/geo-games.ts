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
import { openPractice, sealPractice } from './practice-token';
import { getGameRules } from './rules';
import { parisDay } from './streak';

// "Où est-ce ?" (decided on 2026-12-08): each Paris day, game_rules.
// geo_rounds_per_day photos of monuments, the same for every player, drawn on
// the day's first read among the visible cards with a photo and a point in a
// department the map draws (the metropolitan ones and the five overseas). The
// player places each on the map of France, one after the other; a guess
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
  guess: { latitude: number; longitude: number };
  distanceMetres: number;
  score: number;
  answer: GeoAnswer;
}

export interface GeoDayView {
  day: string;
  rounds: number;
  results: GeoRoundResult[];
  /** The photo to place now, from 1; null once all are. */
  next: number | null;
  total: number;
  /** Credited once the day's last photo is placed. */
  coins: number;
  pointsPerCoin: number;
}

async function playerGuesses(executor: Executor, userId: string, collectionId: number, day: string) {
  return executor
    .select({
      position: geoGuesses.position,
      latitude: geoGuesses.latitude,
      longitude: geoGuesses.longitude,
      distanceMetres: geoGuesses.distanceMetres,
      score: geoGuesses.score,
    })
    .from(geoGuesses)
    .where(and(eq(geoGuesses.userId, userId), eq(geoGuesses.collectionId, collectionId), eq(geoGuesses.day, day)))
    .orderBy(asc(geoGuesses.position));
}

/** Today's game as the player stands with it; null when no card can be played. */
export async function getGeoDayView(userId: string, collectionId: number, now: Date): Promise<GeoDayView | null> {
  const day = parisDay(now);
  const [rounds, rules, guesses] = await Promise.all([
    ensureGeoDay(db, collectionId, day),
    getGameRules(db, collectionId),
    playerGuesses(db, userId, collectionId, day),
  ]);
  if (rounds.length === 0) return null;
  const byPosition = new Map(rounds.map((round) => [round.position, round.cardId]));
  const answers = await readAnswers(db, guesses.map((guess) => byPosition.get(guess.position)!).filter(Boolean));
  const results = guesses.map((guess) => ({
    position: guess.position,
    guess: { latitude: guess.latitude, longitude: guess.longitude },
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
    total,
    coins: done ? geoCoins(total, rules.geoPointsPerCoin) : 0,
    pointsPerCoin: rules.geoPointsPerCoin,
  };
}

/** Whether the player placed all of today's photos: what the home counts. */
export async function geoDayDone(userId: string, collectionId: number, now: Date): Promise<boolean> {
  const day = parisDay(now);
  const [[rounds], [guesses]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(dailyGeoRounds)
      .where(and(eq(dailyGeoRounds.collectionId, collectionId), eq(dailyGeoRounds.day, day))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(geoGuesses)
      .where(and(eq(geoGuesses.userId, userId), eq(geoGuesses.collectionId, collectionId), eq(geoGuesses.day, day))),
  ]);
  return rounds.count > 0 && guesses.count >= rounds.count;
}

/**
 * Places today's next photo, under a lock on the player's day: a photo is
 * placed once and in order (a form sent twice changes nothing). The last one
 * credits the day's coins (reason `geo_game`, referenced "<collection ID>:<day>").
 */
export async function guessGeo(
  database: Database,
  input: { userId: string; collectionId: number; day: string; position: number; latitude: number; longitude: number; now: Date },
): Promise<GeoRoundResult & { coins: number; last: boolean }> {
  const { userId, collectionId, day, position, latitude, longitude, now } = input;
  if (day !== parisDay(now)) throw new GameError('geoOver');
  if (!validPoint(latitude, longitude)) throw new GameError('geoRound');
  return database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`geo:${userId}:${collectionId}:${day}`}, 0))`);
    const rounds = await readRounds(tx, collectionId, day);
    const round = rounds.find((entry) => entry.position === position);
    if (!round) throw new GameError('geoRound');
    const guesses = await playerGuesses(tx, userId, collectionId, day);
    const answer = (await readAnswers(tx, [round.cardId])).get(round.cardId)!;
    const already = guesses.find((guess) => guess.position === position);
    if (already) {
      return {
        position,
        guess: { latitude: already.latitude, longitude: already.longitude },
        distanceMetres: already.distanceMetres,
        score: already.score,
        answer,
        coins: 0,
        last: guesses.length >= rounds.length,
      };
    }
    if (position !== guesses.length + 1) throw new GameError('geoRound');
    const distance = Math.round(distanceMetres([latitude, longitude], [answer.latitude, answer.longitude]));
    const score = geoScore(distance);
    await tx.insert(geoGuesses).values({
      userId,
      collectionId,
      day,
      position,
      latitude,
      longitude,
      distanceMetres: distance,
      score,
      createdAt: now,
    });
    const last = guesses.length + 1 >= rounds.length;
    let coins = 0;
    if (last) {
      const total = guesses.reduce((sum, guess) => sum + guess.score, score);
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
    return { position, guess: { latitude, longitude }, distanceMetres: distance, score, answer, coins, last };
  });
}

/** The photo of one of today's rounds, once the rounds before it are placed: the photo route shows no further. */
export async function geoRoundPhoto(userId: string, collectionId: number, day: string, position: number): Promise<string | null> {
  const [round] = await db
    .select({ image: cards.photoImage })
    .from(dailyGeoRounds)
    .innerJoin(cards, eq(cards.id, dailyGeoRounds.cardId))
    .where(and(eq(dailyGeoRounds.collectionId, collectionId), eq(dailyGeoRounds.day, day), eq(dailyGeoRounds.position, position)));
  if (!round?.image) return null;
  const [{ placed }] = await db
    .select({ placed: sql<number>`count(*)::int` })
    .from(geoGuesses)
    .where(and(eq(geoGuesses.userId, userId), eq(geoGuesses.collectionId, collectionId), eq(geoGuesses.day, day)));
  return position <= placed + 1 ? round.image : null;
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

/** A practice guess's distance, points and monument; null for a token altered or expired. */
export async function checkPracticeGeo(token: string, latitude: number, longitude: number, now: Date) {
  const round = openPractice<PracticeGeo>(token, now);
  if (!round || !validPoint(latitude, longitude)) return null;
  const answer = (await readAnswers(db, [round.c])).get(round.c);
  if (!answer) return null;
  const distance = Math.round(distanceMetres([latitude, longitude], [answer.latitude, answer.longitude]));
  return { guess: { latitude, longitude }, distanceMetres: distance, score: geoScore(distance), answer };
}

/** The image of a practice round. */
export async function practiceGeoPhoto(token: string, now: Date): Promise<string | null> {
  const round = openPractice<PracticeGeo>(token, now);
  if (!round) return null;
  const [card] = await db.select({ image: cards.photoImage }).from(cards).where(eq(cards.id, round.c));
  return card?.image ?? null;
}
