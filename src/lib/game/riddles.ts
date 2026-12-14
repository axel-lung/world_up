import { and, asc, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { type Database, db, type Transaction } from '@/db';
import { commonsFileUrl } from '@/lib/catalog/cards';
import { cards, dailyRiddles, riddleAttempts } from '@/db/schema';
import type { Rarity } from '@/lib/rarity';
import { addCoins } from './coins';
import { type RandomInt, secureRandom } from './draw';
import { GameError } from './game-error';
import { MINIGAME_RARITIES } from './minigame-cards';
import { openPractice, sealPractice } from './practice-token';
import { drawFocus, orderChoices, pickDecoys, riddleCoins, riddleLost, riddleStep } from './riddle';
import { roundDeadline, roundExpired, roundRemainingMs } from './round-clock';
import { getGameRules } from './rules';
import { parisDay } from './streak';

// "Quel est ce monument ?" (decided on 2026-12-08): one riddle a Paris day,
// the same for every player, drawn on its first read among the visible cards
// of MINIGAME_RARITIES with a photo (owned or not). The page shows a detail of the photo, cut by
// the server (the photo route checks the step the player has reached), and
// four names; each wrong answer widens the detail. Each step lasts
// game_rules.minigame_round_seconds (decided on 2026-12-09): one run out of
// time counts as a wrong answer, and a fourth loss loses the riddle. Solved at
// the first, second or third try, it pays game_rules.riddle_coins_*; the
// fourth pays nothing.
// The practice rounds are any such card, as often as wished, and pay nothing.

type Executor = Database | Transaction;

/** Days a card waits before it can be the day's riddle again, as long as others are left. */
const RIDDLE_REPEAT_DAYS = 365;

const nameable = (collectionId: number) =>
  and(eq(cards.collectionId, collectionId), isNull(cards.hiddenReason), inArray(cards.rarity, MINIGAME_RARITIES));

const playable = (collectionId: number) => and(nameable(collectionId), isNotNull(cards.photoImage), isNotNull(cards.photoWidth));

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

/** A playable card drawn uniformly, avoiding the given ones while others are left; null without any. */
async function drawPhotoCard(executor: Executor, collectionId: number, avoid: number[], random: RandomInt) {
  for (const exclude of avoid.length > 0 ? [avoid, []] : [[]]) {
    const where = and(playable(collectionId), exclude.length > 0 ? notInArray(cards.id, exclude) : undefined);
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

/** Three wrong names for a card: visible cards of the games' rarities (an obscure name would give the answer away), of its family as long as it has some. */
async function drawDecoys(executor: Executor, collectionId: number, answer: { id: number; name: string; family: string | null }, random: RandomInt) {
  const candidates = await executor
    .select({ id: cards.id, name: cards.name, family: cards.family })
    .from(cards)
    .where(nameable(collectionId));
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

/** The day's riddle, drawn on its first read under a lock on the day; null when no card can be played. */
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

export type RiddleStatus = 'ready' | 'running' | 'paused' | 'solved' | 'lost';

export interface RiddleView {
  day: string;
  /**
   * ready: not started; running: a step's clock runs; paused: a step ran out
   * of time while the page was away, the next one waits for the player;
   * solved or lost: over, the monument shown.
   */
  status: RiddleStatus;
  choices: RiddleChoice[];
  /** The player's answers so far, in order. */
  guesses: number[];
  /** Steps whose time ran out. */
  timeouts: number;
  solved: boolean;
  /** The detail shown now: 0 to 3. */
  step: number;
  /** The milliseconds left on the running step's clock. */
  remainingMs: number;
  /** The seconds a step lasts. */
  seconds: number;
  coins: number;
  /** Once over. */
  answer: RiddleAnswer | null;
  /** What the next right answer would pay. */
  nextCoins: number;
}

interface Attempt {
  guesses: number[];
  timeouts: number;
  stepStartedAt: Date | null;
  solved: boolean;
  finishedAt: Date | null;
  coins: number;
}

const attemptColumns = {
  guesses: riddleAttempts.guesses,
  timeouts: riddleAttempts.timeouts,
  stepStartedAt: riddleAttempts.stepStartedAt,
  solved: riddleAttempts.solved,
  finishedAt: riddleAttempts.finishedAt,
  coins: riddleAttempts.coins,
};

const attemptKey = (userId: string, collectionId: number, day: string) =>
  and(eq(riddleAttempts.userId, userId), eq(riddleAttempts.collectionId, collectionId), eq(riddleAttempts.day, day));

/** Wrong answers and steps run out of time: each widens the detail and lowers the coins. */
const lossesOf = (attempt: Pick<Attempt, 'guesses' | 'timeouts' | 'solved'>) =>
  attempt.guesses.length - (attempt.solved ? 1 : 0) + attempt.timeouts;

/** Whether the running step's clock ran out, answer or not. */
const runOut = (attempt: Attempt, seconds: number, now: Date) =>
  attempt.finishedAt === null && attempt.stepStartedAt !== null && roundExpired(attempt.stepStartedAt, seconds, now);

/**
 * Records a step run out of time, on the attempt row the caller holds: one
 * more loss, and the clock stops (the next step waits for the player) or the
 * riddle is lost.
 */
async function settleRunOut(tx: Transaction, key: ReturnType<typeof attemptKey>, attempt: Attempt, seconds: number): Promise<Attempt> {
  const timeouts = attempt.timeouts + 1;
  const lost = riddleLost(lossesOf({ ...attempt, timeouts }));
  const settled = {
    ...attempt,
    timeouts,
    stepStartedAt: null,
    finishedAt: lost ? roundDeadline(attempt.stepStartedAt!, seconds) : null,
  };
  await tx.update(riddleAttempts).set({ timeouts, stepStartedAt: null, finishedAt: settled.finishedAt }).where(key);
  return settled;
}

/** The player's attempt row, held, with a step run out of time recorded; null before the riddle is started. */
async function holdAttempt(tx: Transaction, userId: string, collectionId: number, day: string, seconds: number, now: Date) {
  const key = attemptKey(userId, collectionId, day);
  const [attempt] = await tx.select(attemptColumns).from(riddleAttempts).where(key).for('update');
  if (!attempt) return null;
  if (!runOut(attempt, seconds, now)) return { key, attempt, settled: false };
  return { key, attempt: await settleRunOut(tx, key, attempt, seconds), settled: true };
}

/** Today's riddle as the player stands with it, a step run out of time recorded; null when there is none. */
export async function getRiddleView(userId: string, collectionId: number, now: Date): Promise<RiddleView | null> {
  const day = parisDay(now);
  const [riddle, rules] = await Promise.all([ensureRiddle(db, collectionId, day), getGameRules(db, collectionId)]);
  if (!riddle) return null;
  const seconds = rules.minigameRoundSeconds;
  const [choices, [read]] = await Promise.all([
    choicesOf(db, riddle),
    db.select(attemptColumns).from(riddleAttempts).where(attemptKey(userId, collectionId, day)),
  ]);
  let attempt: Attempt | null = read ?? null;
  if (attempt && runOut(attempt, seconds, now)) {
    attempt = (await db.transaction(async (tx) => (await holdAttempt(tx, userId, collectionId, day, seconds, now))?.attempt)) ?? null;
  }
  const guesses = attempt?.guesses ?? [];
  const timeouts = attempt?.timeouts ?? 0;
  const solved = attempt?.solved ?? false;
  const losses = attempt ? lossesOf(attempt) : 0;
  const status: RiddleStatus = !attempt
    ? 'ready'
    : attempt.finishedAt
      ? solved
        ? 'solved'
        : 'lost'
      : attempt.stepStartedAt
        ? 'running'
        : 'paused';
  return {
    day,
    status,
    choices,
    guesses,
    timeouts,
    solved,
    step: riddleStep(losses, solved || status === 'lost'),
    remainingMs: status === 'running' ? roundRemainingMs(attempt!.stepStartedAt!, seconds, now) : 0,
    seconds,
    coins: attempt?.coins ?? 0,
    answer: status === 'solved' || status === 'lost' ? await readAnswer(db, riddle.cardId) : null,
    nextCoins: riddleCoins(rules, losses + 1),
  };
}

/** Whether the player played today's riddle to the end, found or lost: what the home counts. */
export async function riddleDone(userId: string, collectionId: number, now: Date): Promise<boolean> {
  const day = parisDay(now);
  const [[attempt], rules] = await Promise.all([
    db.select(attemptColumns).from(riddleAttempts).where(attemptKey(userId, collectionId, day)),
    getGameRules(db, collectionId),
  ]);
  if (!attempt) return false;
  if (attempt.finishedAt) return true;
  // The last step's time ran out and nobody came back to see it
  return runOut(attempt, rules.minigameRoundSeconds, now) && riddleLost(lossesOf(attempt) + 1);
}

/**
 * Starts today's riddle, or its next step after one ran out of time while
 * the page was away: the step's clock runs from now. Starting a running or
 * finished riddle changes nothing.
 */
export async function startRiddle(database: Database, input: { userId: string; collectionId: number; day: string; now: Date }): Promise<void> {
  const { userId, collectionId, day, now } = input;
  if (day !== parisDay(now)) throw new GameError('riddleOver');
  const riddle = await ensureRiddle(database, collectionId, day);
  if (!riddle) throw new GameError('riddleOver');
  const { minigameRoundSeconds: seconds } = await getGameRules(database, collectionId);
  await database.transaction(async (tx) => {
    await tx
      .insert(riddleAttempts)
      .values({ userId, collectionId, day, guesses: [], stepStartedAt: now, createdAt: now })
      .onConflictDoNothing();
    const held = await holdAttempt(tx, userId, collectionId, day, seconds, now);
    if (held && !held.attempt.finishedAt && !held.attempt.stepStartedAt) {
      await tx.update(riddleAttempts).set({ stepStartedAt: now }).where(held.key);
    }
  });
}

export interface RiddleGuess {
  /**
   * right: solved; wrong: the next step runs; timeout: the step ran out of
   * time (answer too late or none, cardId null); over: the riddle was already
   * finished, nothing changed.
   */
  outcome: 'right' | 'wrong' | 'timeout' | 'over';
  /** Whether the riddle is over now, found or lost. */
  finished: boolean;
  /** Coins credited by this answer. */
  coins: number;
}

/**
 * One answer to today's riddle, or none when its step ran out of time
 * (cardId null), in a transaction holding the player's attempt row. An answer
 * arriving after the step's clock (and its grace) counts as time run out. A
 * wrong answer or a time out widens the detail and starts the next step's
 * clock at once; the fourth loss loses the riddle. The right one solves it
 * and credits its coins (reason `riddle`, referenced "<collection ID>:<day>"),
 * so a form sent twice pays once. An answer already given counts once.
 */
export async function guessRiddle(
  database: Database,
  input: { userId: string; collectionId: number; day: string; cardId: number | null; now: Date },
): Promise<RiddleGuess> {
  const { userId, collectionId, day, cardId, now } = input;
  if (day !== parisDay(now)) throw new GameError('riddleOver');
  const riddle = await readRiddle(database, collectionId, day);
  if (!riddle) throw new GameError('riddleOver');
  if (cardId !== null && cardId !== riddle.cardId && !riddle.decoyIds.includes(cardId)) throw new GameError('riddleChoice');
  return database.transaction(async (tx) => {
    const rules = await getGameRules(tx, collectionId);
    const held = await holdAttempt(tx, userId, collectionId, day, rules.minigameRoundSeconds, now);
    if (!held) throw new GameError('riddleNotStarted');
    const { key, attempt, settled } = held;
    // Lost by this answer come too late, or over already
    if (attempt.finishedAt) return { outcome: settled ? 'timeout' : 'over', finished: true, coins: 0 };
    // The step ran out (the answer came too late) or no step runs: nothing to answer
    if (!attempt.stepStartedAt) return { outcome: 'timeout', finished: false, coins: 0 };
    if (cardId !== null && attempt.guesses.includes(cardId)) return { outcome: 'wrong', finished: false, coins: 0 };

    if (cardId === riddle.cardId) {
      const guesses = [...attempt.guesses, cardId];
      const coins = riddleCoins(rules, lossesOf(attempt) + 1);
      await tx.update(riddleAttempts).set({ guesses, solved: true, stepStartedAt: null, finishedAt: now, coins }).where(key);
      if (coins > 0) {
        await addCoins(tx, {
          userId,
          collectionId,
          amount: coins,
          reason: 'riddle',
          reference: `${collectionId}:${day}`,
          details: { day, tries: lossesOf(attempt) + 1 },
          now,
        });
      }
      return { outcome: 'right', finished: true, coins };
    }

    const next = cardId === null ? { ...attempt, timeouts: attempt.timeouts + 1 } : { ...attempt, guesses: [...attempt.guesses, cardId] };
    const lost = riddleLost(lossesOf(next));
    await tx
      .update(riddleAttempts)
      .set({ guesses: next.guesses, timeouts: next.timeouts, stepStartedAt: lost ? null : now, finishedAt: lost ? now : null })
      .where(key);
    return { outcome: cardId === null ? 'timeout' : 'wrong', finished: lost, coins: 0 };
  });
}

/**
 * What the photo route needs for today's detail: the image, its size and
 * focus, the step the player reached, and whether it may be shown: while a
 * step runs or once the riddle is over, never before it is started nor
 * between steps.
 */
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
  const [attempt] = await db.select(attemptColumns).from(riddleAttempts).where(attemptKey(userId, collectionId, day));
  const finished = attempt?.finishedAt != null;
  return {
    ...row,
    image: row.image,
    width: row.width,
    height: row.height,
    step: attempt ? riddleStep(lossesOf(attempt), finished) : 0,
    shown: finished || attempt?.stepStartedAt != null,
  };
}

/** The player's daily riddles, for the account export. */
export async function playerRiddles(userId: string) {
  return db
    .select({
      day: riddleAttempts.day,
      tries: sql<number>`cardinality(${riddleAttempts.guesses})`,
      timeouts: riddleAttempts.timeouts,
      solved: riddleAttempts.solved,
      coins: riddleAttempts.coins,
    })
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

/** A practice riddle: any playable card, sealed in a token. Null when none can be played. */
export async function newPracticeRiddle(collectionId: number, now: Date, random: RandomInt = secureRandom): Promise<PracticeRound | null> {
  const card = await drawPhotoCard(db, collectionId, [], random);
  if (!card) return null;
  const decoyIds = await drawDecoys(db, collectionId, card, random);
  const focus = drawFocus(random);
  const token = sealPractice<PracticeRiddle>({ c: card.id, d: decoyIds, x: focus.x, y: focus.y }, now);
  return { token, choices: await choicesOf(db, { cardId: card.id, decoyIds }) };
}

/**
 * Whether a practice answer is right, with the monument once it is or once
 * the player gives up (cardId null: the last step's time ran out); null for
 * a token altered or expired. The page keeps a practice round's clock.
 */
export async function checkPracticeRiddle(
  token: string,
  cardId: number | null,
  now: Date,
): Promise<{ correct: boolean; answer: RiddleAnswer | null } | null> {
  const round = openPractice<PracticeRiddle>(token, now);
  if (!round) return null;
  const correct = round.c === cardId;
  return { correct, answer: correct || cardId === null ? await readAnswer(db, round.c) : null };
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
