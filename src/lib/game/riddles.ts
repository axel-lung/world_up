import { and, asc, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { type Database, db, type Transaction } from '@/db';
import { commonsFileUrl } from '@/lib/catalog/cards';
import { cards, dailyRiddles, riddleAttempts } from '@/db/schema';
import type { Rarity } from '@/lib/rarity';
import { addCoins } from './coins';
import { type RandomInt, secureRandom } from './draw';
import { GameError } from './game-error';
import { openPractice, sealPractice } from './practice-token';
import { drawFocus, orderChoices, pickDecoys, riddleCoins, riddleStep } from './riddle';
import { getGameRules } from './rules';
import { parisDay } from './streak';

// "Quel est ce monument ?" (decided on 2026-12-08): one riddle a Paris day,
// the same for every player, drawn on its first read among the visible cards
// with a photo (owned or not). The page shows a detail of the photo, cut by
// the server (the photo route checks the step the player has reached), and
// four names; each wrong answer widens the detail. Solved at the first, second
// or third try, it pays game_rules.riddle_coins_*; the fourth pays nothing.
// The practice rounds are any card, as often as wished, and pay nothing.

type Executor = Database | Transaction;

/** Days a card waits before it can be the day's riddle again, as long as others are left. */
const RIDDLE_REPEAT_DAYS = 365;

const visibleWithPhoto = (collectionId: number) =>
  and(eq(cards.collectionId, collectionId), isNull(cards.hiddenReason), isNotNull(cards.photoImage), isNotNull(cards.photoWidth));

export interface RiddleAnswer {
  id: number;
  slug: string;
  name: string;
  rarity: Rarity;
  image: string;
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
  image: sql<string>`${cards.photoImage}`,
  author: cards.photoAuthor,
  license: cards.photoLicense,
  licenseUrl: cards.photoLicenseUrl,
  commonsFile: cards.photoCommonsFile,
};

async function readAnswer(executor: Executor, cardId: number): Promise<RiddleAnswer> {
  const [{ commonsFile, ...answer }] = await executor.select(answerColumns).from(cards).where(eq(cards.id, cardId));
  return { ...answer, commonsUrl: commonsFile ? commonsFileUrl(commonsFile) : null };
}

/** A card with a photo drawn uniformly, avoiding the given ones while others are left; null without any. */
async function drawPhotoCard(executor: Executor, collectionId: number, avoid: number[], random: RandomInt) {
  for (const exclude of avoid.length > 0 ? [avoid, []] : [[]]) {
    const where = and(visibleWithPhoto(collectionId), exclude.length > 0 ? notInArray(cards.id, exclude) : undefined);
    const [{ total }] = await executor.select({ total: sql<number>`count(*)::int` }).from(cards).where(where);
    if (total === 0) continue;
    const [card] = await executor
      .select({ id: cards.id, name: cards.name, family: cards.family })
      .from(cards)
      .where(where)
      .orderBy(asc(cards.id))
      .limit(1)
      .offset(random(total));
    if (card) return card;
  }
  return null;
}

/** Three wrong names for a card: visible cards, of its family as long as it has some. */
async function drawDecoys(executor: Executor, collectionId: number, answer: { id: number; name: string; family: string | null }, random: RandomInt) {
  const candidates = await executor
    .select({ id: cards.id, name: cards.name, family: cards.family })
    .from(cards)
    .where(and(eq(cards.collectionId, collectionId), isNull(cards.hiddenReason)));
  return pickDecoys(answer, candidates, random).map((card) => card.id);
}

interface StoredRiddle {
  day: string;
  cardId: number;
  decoyIds: number[];
  focusX: number;
  focusY: number;
}

async function readRiddle(executor: Executor, collectionId: number, day: string): Promise<StoredRiddle | null> {
  const [row] = await executor
    .select({
      day: dailyRiddles.day,
      cardId: dailyRiddles.cardId,
      decoyIds: dailyRiddles.decoyIds,
      focusX: dailyRiddles.focusX,
      focusY: dailyRiddles.focusY,
    })
    .from(dailyRiddles)
    .where(and(eq(dailyRiddles.collectionId, collectionId), eq(dailyRiddles.day, day)));
  return row ?? null;
}

/** The day's riddle, drawn on its first read under a lock on the day; null when no card has a photo. */
export async function ensureRiddle(
  database: Database,
  collectionId: number,
  day: string,
  random: RandomInt = secureRandom,
): Promise<StoredRiddle | null> {
  const stored = await readRiddle(database, collectionId, day);
  if (stored) return stored;
  return database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`riddle:${collectionId}:${day}`}, 0))`);
    const again = await readRiddle(tx, collectionId, day);
    if (again) return again;
    const recent = await tx
      .select({ cardId: dailyRiddles.cardId })
      .from(dailyRiddles)
      .where(
        and(eq(dailyRiddles.collectionId, collectionId), sql`${dailyRiddles.day} > ${day}::date - ${RIDDLE_REPEAT_DAYS}::int`),
      );
    const card = await drawPhotoCard(tx, collectionId, recent.map((row) => row.cardId), random);
    if (!card) return null;
    const decoyIds = await drawDecoys(tx, collectionId, card, random);
    const focus = drawFocus(random);
    const row = { day, cardId: card.id, decoyIds, focusX: focus.x, focusY: focus.y };
    await tx.insert(dailyRiddles).values({ collectionId, ...row });
    return row;
  });
}

export interface RiddleChoice {
  id: number;
  name: string;
}

async function choicesOf(executor: Executor, riddle: Pick<StoredRiddle, 'cardId' | 'decoyIds'>): Promise<RiddleChoice[]> {
  const rows = await executor
    .select({ id: cards.id, name: cards.name })
    .from(cards)
    .where(inArray(cards.id, [riddle.cardId, ...riddle.decoyIds]));
  return orderChoices(rows);
}

export interface RiddleView {
  day: string;
  choices: RiddleChoice[];
  /** The player's answers so far, in order. */
  guesses: number[];
  solved: boolean;
  /** The detail shown now: 0 to 3. */
  step: number;
  coins: number;
  /** Once solved. */
  answer: RiddleAnswer | null;
  /** What the next right answer would pay. */
  nextCoins: number;
}

/** Today's riddle as the player stands with it; null when there is none. */
export async function getRiddleView(userId: string, collectionId: number, now: Date): Promise<RiddleView | null> {
  const day = parisDay(now);
  const [riddle, rules] = await Promise.all([ensureRiddle(db, collectionId, day), getGameRules(db, collectionId)]);
  if (!riddle) return null;
  const [choices, [attempt]] = await Promise.all([
    choicesOf(db, riddle),
    db
      .select({ guesses: riddleAttempts.guesses, solved: riddleAttempts.solved, coins: riddleAttempts.coins })
      .from(riddleAttempts)
      .where(and(eq(riddleAttempts.userId, userId), eq(riddleAttempts.collectionId, collectionId), eq(riddleAttempts.day, day))),
  ]);
  const guesses = attempt?.guesses ?? [];
  const solved = attempt?.solved ?? false;
  return {
    day,
    choices,
    guesses,
    solved,
    step: riddleStep(guesses.length - (solved ? 1 : 0), solved),
    coins: attempt?.coins ?? 0,
    answer: solved ? await readAnswer(db, riddle.cardId) : null,
    nextCoins: riddleCoins(rules, guesses.length + 1),
  };
}

/** Whether the player played today's riddle to the end: what the home counts. */
export async function riddleDone(userId: string, collectionId: number, now: Date): Promise<boolean> {
  const [attempt] = await db
    .select({ solved: riddleAttempts.solved })
    .from(riddleAttempts)
    .where(
      and(eq(riddleAttempts.userId, userId), eq(riddleAttempts.collectionId, collectionId), eq(riddleAttempts.day, parisDay(now))),
    );
  return attempt?.solved ?? false;
}

export interface RiddleGuess {
  correct: boolean;
  /** Coins credited by this answer. */
  coins: number;
}

/**
 * One answer to today's riddle, in a transaction holding the player's
 * attempt row: an answer already given counts once; the right one solves the
 * riddle and credits its coins (reason `riddle`, referenced
 * "<collection ID>:<day>"), so a form sent twice pays once.
 */
export async function guessRiddle(
  database: Database,
  input: { userId: string; collectionId: number; day: string; cardId: number; now: Date },
): Promise<RiddleGuess> {
  const { userId, collectionId, day, cardId, now } = input;
  if (day !== parisDay(now)) throw new GameError('riddleOver');
  const riddle = await readRiddle(database, collectionId, day);
  if (!riddle) throw new GameError('riddleOver');
  if (cardId !== riddle.cardId && !riddle.decoyIds.includes(cardId)) throw new GameError('riddleChoice');
  return database.transaction(async (tx) => {
    const key = and(eq(riddleAttempts.userId, userId), eq(riddleAttempts.collectionId, collectionId), eq(riddleAttempts.day, day));
    await tx.insert(riddleAttempts).values({ userId, collectionId, day, guesses: [], createdAt: now }).onConflictDoNothing();
    const [attempt] = await tx
      .select({ guesses: riddleAttempts.guesses, solved: riddleAttempts.solved })
      .from(riddleAttempts)
      .where(key)
      .for('update');
    const correct = cardId === riddle.cardId;
    if (attempt.solved || attempt.guesses.includes(cardId)) return { correct, coins: 0 };
    const guesses = [...attempt.guesses, cardId];
    if (!correct) {
      await tx.update(riddleAttempts).set({ guesses }).where(key);
      return { correct, coins: 0 };
    }
    const coins = riddleCoins(await getGameRules(tx, collectionId), guesses.length);
    await tx.update(riddleAttempts).set({ guesses, solved: true, finishedAt: now, coins }).where(key);
    if (coins > 0) {
      await addCoins(tx, {
        userId,
        collectionId,
        amount: coins,
        reason: 'riddle',
        reference: `${collectionId}:${day}`,
        details: { day, tries: guesses.length },
        now,
      });
    }
    return { correct, coins };
  });
}

/** What the photo route needs for today's detail: the image, its size and focus, and the step the player reached. */
export async function riddlePhoto(userId: string, collectionId: number, day: string) {
  const [row] = await db
    .select({
      image: cards.photoImage,
      width: cards.photoWidth,
      height: cards.photoHeight,
      focusX: dailyRiddles.focusX,
      focusY: dailyRiddles.focusY,
    })
    .from(dailyRiddles)
    .innerJoin(cards, eq(cards.id, dailyRiddles.cardId))
    .where(and(eq(dailyRiddles.collectionId, collectionId), eq(dailyRiddles.day, day)));
  if (!row?.image || !row.width || !row.height) return null;
  const [attempt] = await db
    .select({ guesses: riddleAttempts.guesses, solved: riddleAttempts.solved })
    .from(riddleAttempts)
    .where(and(eq(riddleAttempts.userId, userId), eq(riddleAttempts.collectionId, collectionId), eq(riddleAttempts.day, day)));
  const wrong = (attempt?.guesses.length ?? 0) - (attempt?.solved ? 1 : 0);
  return { ...row, image: row.image, width: row.width, height: row.height, step: riddleStep(wrong, attempt?.solved ?? false) };
}

/** The player's daily riddles, for the account export. */
export async function playerRiddles(userId: string) {
  return db
    .select({ day: riddleAttempts.day, tries: sql<number>`cardinality(${riddleAttempts.guesses})`, solved: riddleAttempts.solved, coins: riddleAttempts.coins })
    .from(riddleAttempts)
    .where(eq(riddleAttempts.userId, userId))
    .orderBy(asc(riddleAttempts.day));
}

// Practice

interface PracticeRiddle {
  c: number;
  d: number[];
  x: number;
  y: number;
}

export interface PracticeRound {
  token: string;
  choices: RiddleChoice[];
}

/** A practice riddle: any visible card with a photo, sealed in a token. Null when no card has a photo. */
export async function newPracticeRiddle(collectionId: number, now: Date, random: RandomInt = secureRandom): Promise<PracticeRound | null> {
  const card = await drawPhotoCard(db, collectionId, [], random);
  if (!card) return null;
  const decoyIds = await drawDecoys(db, collectionId, card, random);
  const focus = drawFocus(random);
  const token = sealPractice<PracticeRiddle>({ c: card.id, d: decoyIds, x: focus.x, y: focus.y }, now);
  return { token, choices: await choicesOf(db, { cardId: card.id, decoyIds }) };
}

/** Whether a practice answer is right, with the monument once it is; null for a token altered or expired. */
export async function checkPracticeRiddle(
  token: string,
  cardId: number,
  now: Date,
): Promise<{ correct: boolean; answer: RiddleAnswer | null } | null> {
  const round = openPractice<PracticeRiddle>(token, now);
  if (!round) return null;
  const correct = round.c === cardId;
  return { correct, answer: correct ? await readAnswer(db, round.c) : null };
}

/** What the photo route needs for a practice detail. Every step is open: a practice round pays nothing. */
export async function practiceRiddlePhoto(token: string, now: Date) {
  const round = openPractice<PracticeRiddle>(token, now);
  if (!round) return null;
  const [row] = await db
    .select({ image: cards.photoImage, width: cards.photoWidth, height: cards.photoHeight })
    .from(cards)
    .where(eq(cards.id, round.c));
  if (!row?.image || !row.width || !row.height) return null;
  return { image: row.image, width: row.width, height: row.height, focusX: round.x, focusY: round.y };
}
