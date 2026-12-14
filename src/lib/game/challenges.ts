import { and, asc, eq, type SQL, sql } from 'drizzle-orm';
import { type Database, db, type Transaction } from '@/db';
import { challengeClaims, challenges, packState, weeklyChallenges } from '@/db/schema';
import { RARITIES, type Rarity } from '@/lib/rarity';
import { parisWeek, pickChallenges, shiftWeek } from './challenge';
import { addCoins } from './coins';
import { type RandomInt, secureRandom } from './draw';
import { GameError } from './game-error';
import { ensureReserve } from './packs';
import { refill } from './refill';
import { getGameRules } from './rules';

// Weekly challenges (decided on 2026-12-07): each Monday (in Paris) the same
// game_rules.challenges_per_week challenges are drawn from the active ones of
// the catalogue for every player, on the week's first read. A player's
// progress is counted on read from what they did that week (packs, fusions,
// resales, trades, visits): nothing is counted as it happens. Each challenge
// done is claimed once for its coins, that week or the next; claiming them
// all adds game_rules.challenge_bonus_packs to the reserve, even beyond its
// maximum, like a streak's milestone.

type Executor = Database | Transaction;

export type ChallengeKind = (typeof challenges.$inferSelect)['kind'];

export interface WeekChallenge {
  position: number;
  kind: ChallengeKind;
  threshold: number;
  rarity: Rarity | null;
  rewardCoins: number;
}

const weekColumns = {
  position: weeklyChallenges.position,
  kind: weeklyChallenges.kind,
  threshold: weeklyChallenges.threshold,
  rarity: weeklyChallenges.rarity,
  rewardCoins: weeklyChallenges.rewardCoins,
};

async function readWeek(executor: Executor, collectionId: number, week: string): Promise<WeekChallenge[]> {
  return executor
    .select(weekColumns)
    .from(weeklyChallenges)
    .where(and(eq(weeklyChallenges.collectionId, collectionId), eq(weeklyChallenges.week, week)))
    .orderBy(asc(weeklyChallenges.position));
}

/**
 * The week's challenges, drawn on its first read under a lock on the week, so
 * that two first readers draw once. Their terms are copied: editing the
 * catalogue changes no running week.
 */
export async function ensureWeek(
  database: Database,
  collectionId: number,
  week: string,
  random: RandomInt = secureRandom,
): Promise<WeekChallenge[]> {
  const drawn = await readWeek(database, collectionId, week);
  if (drawn.length > 0) return drawn;
  return database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`challenges:${collectionId}:${week}`}, 0))`);
    const again = await readWeek(tx, collectionId, week);
    if (again.length > 0) return again;
    const rules = await getGameRules(tx, collectionId);
    const catalog = await tx
      .select({
        id: challenges.id,
        kind: challenges.kind,
        threshold: challenges.threshold,
        rarity: challenges.rarity,
        rewardCoins: challenges.rewardCoins,
      })
      .from(challenges)
      .where(and(eq(challenges.collectionId, collectionId), eq(challenges.active, true)));
    const picked = pickChallenges(catalog, rules.challengesPerWeek, random);
    if (picked.length === 0) return [];
    await tx.insert(weeklyChallenges).values(
      picked.map(({ id, ...terms }, index) => ({ collectionId, week, position: index + 1, challengeId: id, ...terms })),
    );
    return readWeek(tx, collectionId, week);
  });
}

export type CatalogEntry = Omit<typeof challenges.$inferSelect, 'collectionId'>;

/** The whole catalogue the weeks are drawn from, active or not, for the back-office. */
export async function getChallengeCatalog(executor: Executor, collectionId: number): Promise<CatalogEntry[]> {
  return executor
    .select({
      id: challenges.id,
      code: challenges.code,
      kind: challenges.kind,
      threshold: challenges.threshold,
      rarity: challenges.rarity,
      rewardCoins: challenges.rewardCoins,
      active: challenges.active,
    })
    .from(challenges)
    .where(eq(challenges.collectionId, collectionId))
    .orderBy(asc(challenges.kind), asc(challenges.threshold), asc(challenges.id));
}

export interface WeekProgress {
  counts: Record<Exclude<ChallengeKind, 'rarity_drawn'>, number>;
  /** Cards drawn from packs, by rarity. */
  drawn: Record<Rarity, number>;
}

/** What the player did in the Paris week starting on `week` (a Monday), in this collection. */
export async function weekProgress(executor: Executor, userId: string, collectionId: number, week: string): Promise<WeekProgress> {
  const from = sql`(${week}::date::timestamp AT TIME ZONE 'Europe/Paris')`;
  const to = sql`((${week}::date + 7)::timestamp AT TIME ZONE 'Europe/Paris')`;
  const during = (column: SQL) => sql`${column} >= ${from} AND ${column} < ${to}`;
  const openings = sql`po.user_id = ${userId} AND po.collection_id = ${collectionId} AND ${during(sql`po.created_at`)}`;
  const ownFusions = sql`f.user_id = ${userId} AND f.collection_id = ${collectionId} AND ${during(sql`f.created_at`)}`;
  const result = await executor.execute<Record<string, number>>(sql`
    SELECT
      (SELECT count(*) FROM pack_openings AS po WHERE ${openings})::int AS packs_opened,
      (SELECT count(DISTINCT (po.created_at AT TIME ZONE 'Europe/Paris')::date) FROM pack_openings AS po WHERE ${openings})::int AS days_played,
      ((SELECT count(*) FROM pack_cards AS pc JOIN pack_openings AS po ON po.id = pc.opening_id WHERE ${openings} AND pc.is_new)
        + (SELECT count(*) FROM fusions AS f WHERE ${ownFusions} AND f.is_new))::int AS new_cards,
      (SELECT coalesce(sum((l.details->>'copies')::int), 0) FROM coin_ledger AS l
        WHERE l.user_id = ${userId} AND l.collection_id = ${collectionId} AND l.reason = 'resale' AND ${during(sql`l.created_at`)})::int AS duplicates_resold,
      (SELECT count(*) FROM fusions AS f WHERE ${ownFusions})::int AS fusions,
      (SELECT count(*) FROM trades AS t
        WHERE t.collection_id = ${collectionId} AND t.status = 'accepted'
          AND (t.proposer_id = ${userId} OR t.recipient_id = ${userId}) AND ${during(sql`t.responded_at`)})::int AS trades_completed,
      (SELECT count(*) FROM card_visits AS v
        WHERE v.user_id = ${userId} AND v.collection_id = ${collectionId} AND ${during(sql`v.visited_at`)})::int AS visits`);
  const byRarity = await executor.execute<{ rarity: Rarity; drawn: number }>(sql`
    SELECT c.rarity, count(*)::int AS drawn
    FROM pack_cards AS pc
    JOIN pack_openings AS po ON po.id = pc.opening_id
    JOIN cards AS c ON c.id = pc.card_id
    WHERE ${openings}
    GROUP BY c.rarity`);
  const drawn = Object.fromEntries(RARITIES.map((rarity) => [rarity, 0])) as Record<Rarity, number>;
  for (const row of byRarity.rows) drawn[row.rarity] = row.drawn;
  const row = result.rows[0];
  return {
    counts: {
      packs_opened: row.packs_opened,
      days_played: row.days_played,
      new_cards: row.new_cards,
      duplicates_resold: row.duplicates_resold,
      fusions: row.fusions,
      trades_completed: row.trades_completed,
      visits: row.visits,
    },
    drawn,
  };
}

/** The player's count a challenge is measured on: for a rarity, the cards of it or rarer. */
export function challengeProgress(challenge: Pick<WeekChallenge, 'kind' | 'rarity'>, progress: WeekProgress): number {
  if (challenge.kind !== 'rarity_drawn') return progress.counts[challenge.kind];
  const rank = RARITIES.indexOf(challenge.rarity ?? RARITIES[RARITIES.length - 1]);
  return RARITIES.slice(0, rank + 1).reduce((sum, rarity) => sum + progress.drawn[rarity], 0);
}

async function claimedPositions(executor: Executor, userId: string, collectionId: number, week: string) {
  const rows = await executor
    .select({ position: challengeClaims.position })
    .from(challengeClaims)
    .where(
      and(eq(challengeClaims.userId, userId), eq(challengeClaims.collectionId, collectionId), eq(challengeClaims.week, week)),
    );
  return new Set(rows.map((row) => row.position));
}

export interface ChallengeView extends WeekChallenge {
  progress: number;
  done: boolean;
  claimed: boolean;
}

export interface WeekView {
  week: string;
  challenges: ChallengeView[];
  /** Packs for claiming them all, and whether they were. */
  bonusPacks: number;
  bonusClaimed: boolean;
}

async function weekView(userId: string, collectionId: number, week: string, list: WeekChallenge[], bonusPacks: number): Promise<WeekView> {
  const [progress, claimed] = await Promise.all([
    weekProgress(db, userId, collectionId, week),
    claimedPositions(db, userId, collectionId, week),
  ]);
  const views = list.map((challenge) => {
    const count = challengeProgress(challenge, progress);
    return {
      ...challenge,
      progress: Math.min(count, challenge.threshold),
      done: count >= challenge.threshold,
      claimed: claimed.has(challenge.position),
    };
  });
  return { week, challenges: views, bonusPacks, bonusClaimed: views.length > 0 && views.every((view) => view.claimed) };
}

export interface PlayerChallenges {
  current: WeekView;
  /** When this week ends: next Monday, midnight in Paris. */
  endsAt: Date;
  /** Last week's challenges done but not claimed, which can still be. */
  previous: WeekView | null;
}

/** This week's challenges (drawn if need be) and last week's left to claim, with the player's progress. */
export async function getPlayerChallenges(userId: string, collectionId: number, now: Date): Promise<PlayerChallenges> {
  const week = parisWeek(now);
  const lastWeek = shiftWeek(week, -1);
  const [rules, list, lastList, ends] = await Promise.all([
    getGameRules(db, collectionId),
    ensureWeek(db, collectionId, week),
    readWeek(db, collectionId, lastWeek),
    db.execute<{ ends_at: Date | string }>(
      sql`SELECT ((${shiftWeek(week, 1)}::date)::timestamp AT TIME ZONE 'Europe/Paris') AS ends_at`,
    ),
  ]);
  const [current, previous] = await Promise.all([
    weekView(userId, collectionId, week, list, rules.challengeBonusPacks),
    lastList.length > 0 ? weekView(userId, collectionId, lastWeek, lastList, rules.challengeBonusPacks) : null,
  ]);
  const left = previous && previous.challenges.some((challenge) => challenge.done && !challenge.claimed);
  return { current, endsAt: new Date(ends.rows[0].ends_at), previous: left ? previous : null };
}

/** Challenges done and not yet claimed, this week and last: what the home counts. */
export function claimable(challenges: PlayerChallenges): number {
  return [challenges.current, challenges.previous]
    .flatMap((week) => week?.challenges ?? [])
    .filter((challenge) => challenge.done && !challenge.claimed).length;
}

export interface ChallengeClaim {
  coins: number;
  bonusPacks: number;
  /** The same challenge had already been claimed (a form sent twice). */
  repeated: boolean;
}

/**
 * Claims one challenge done this week or last, in one transaction holding the
 * player's reserve row (then the wallet, the lock order of a streak's
 * repair): checks the progress, records the claim, credits its coins
 * (reason `challenge`, referenced "<collection ID>:<week>:<position>") and,
 * with the week's last claim, adds the bonus packs.
 */
export async function claimChallenge(
  database: Database,
  input: { userId: string; collectionId: number; week: string; position: number; now: Date },
): Promise<ChallengeClaim> {
  const { userId, collectionId, week, position, now } = input;
  const current = parisWeek(now);
  if (week !== current && week !== shiftWeek(current, -1)) throw new GameError('challengeOver');
  return database.transaction(async (tx) => {
    const rules = await getGameRules(tx, collectionId);
    await ensureReserve(tx, userId, collectionId, rules, now);
    const [reserveRow] = await tx
      .select({ packs: packState.packs, lastRefill: packState.lastRefill, notifyWhenFull: packState.notifyWhenFull })
      .from(packState)
      .where(and(eq(packState.userId, userId), eq(packState.collectionId, collectionId)))
      .for('update');

    const list = await readWeek(tx, collectionId, week);
    const challenge = list.find((entry) => entry.position === position);
    if (!challenge) throw new GameError('challengeOver');
    const claimed = await claimedPositions(tx, userId, collectionId, week);
    if (claimed.has(position)) return { coins: 0, bonusPacks: 0, repeated: true };
    if (challengeProgress(challenge, await weekProgress(tx, userId, collectionId, week)) < challenge.threshold) {
      throw new GameError('challengeNotDone');
    }

    await tx.insert(challengeClaims).values({ userId, collectionId, week, position, claimedAt: now });
    if (challenge.rewardCoins > 0) {
      await addCoins(tx, {
        userId,
        collectionId,
        amount: challenge.rewardCoins,
        reason: 'challenge',
        reference: `${collectionId}:${week}:${position}`,
        details: { week, kind: challenge.kind },
        now,
      });
    }

    const all = claimed.size + 1 === list.length;
    const bonusPacks = all ? rules.challengeBonusPacks : 0;
    if (bonusPacks > 0) {
      const reserve = refill(reserveRow, rules, now);
      const packs = reserve.packs + bonusPacks;
      await tx
        .update(packState)
        .set({
          packs,
          lastRefill: reserve.lastRefill,
          notifyWhenFull: reserveRow.notifyWhenFull && packs < rules.maxReserve,
        })
        .where(and(eq(packState.userId, userId), eq(packState.collectionId, collectionId)));
    }
    return { coins: challenge.rewardCoins, bonusPacks, repeated: false };
  });
}

/** The player's claimed challenges, for the account export. */
export async function playerChallengeClaims(userId: string) {
  return db
    .select({
      week: challengeClaims.week,
      kind: weeklyChallenges.kind,
      threshold: weeklyChallenges.threshold,
      rarity: weeklyChallenges.rarity,
      rewardCoins: weeklyChallenges.rewardCoins,
      claimedAt: challengeClaims.claimedAt,
    })
    .from(challengeClaims)
    .innerJoin(
      weeklyChallenges,
      and(
        eq(weeklyChallenges.collectionId, challengeClaims.collectionId),
        eq(weeklyChallenges.week, challengeClaims.week),
        eq(weeklyChallenges.position, challengeClaims.position),
      ),
    )
    .where(eq(challengeClaims.userId, userId))
    .orderBy(asc(challengeClaims.claimedAt));
}
