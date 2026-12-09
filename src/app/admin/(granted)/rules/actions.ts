'use server';

import { refresh } from 'next/cache';
import { z } from 'zod';
import { db } from '@/db';
import { requireAdmin } from '@/lib/admin';
import { DEFAULT_COLLECTION_SLUG } from '@/lib/collections';
import {
  cancelFeaturedWeek,
  planFeaturedWeek,
  publishOdds,
  RulesError,
  updateChallenges,
  updateFusionCosts,
  updateGameRules,
  updateMarketPrices,
  updateMarketRules,
  updateResaleValues,
  updateStreakRewards,
} from '@/lib/game/admin';
import type { OddsSet } from '@/lib/game/draw';
import { getActiveCollection } from '@/lib/game/rules';
import { fromParisDateTime } from '@/lib/paris-time';
import { RARITIES, type Rarity } from '@/lib/rarity';

// Server actions are public endpoints: each one checks the admin session again.

export type RulesState = { error: RulesError['code'] | 'invalid' } | { saved: true } | null;

async function run(work: (collectionId: number, adminId: string) => Promise<void>): Promise<RulesState> {
  const { user } = await requireAdmin();
  const collection = await getActiveCollection(DEFAULT_COLLECTION_SLUG);
  if (!collection) return { error: 'invalid' };
  try {
    await work(collection.id, user.id);
  } catch (error) {
    if (error instanceof RulesError) return { error: error.code };
    throw error;
  }
  refresh();
  return { saved: true };
}

const count = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const rulesSchema = z.object({
  cardsPerPack: count(1, 20),
  signupPacks: count(0, 100),
  refillMinutes: count(1, 7 * 24 * 60),
  maxReserve: count(1, 100),
  coinsPerOpening: count(0, 10_000),
});

export async function saveGameRules(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = rulesSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateGameRules(db, adminId, collectionId, input.data));
}

const repairSchema = z.object({
  streakRepairCoinsPerDay: count(1, 100_000),
  streakRepairMaxCoins: count(1, 10_000_000),
});

const visitSchema = z.object({
  visitRadiusMetres: count(10, 5000),
  visitMaxAccuracyMetres: count(5, 1000),
  visitsPerDay: count(1, 100),
});

/** Unlocking a card on site: the distance, the position's accuracy and the visits a day. */
export async function saveVisitRules(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = visitSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateGameRules(db, adminId, collectionId, input.data));
}

/** What repairing a broken streak costs: so many coins per day, up to the ceiling. */
export async function saveStreakRepair(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = repairSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateGameRules(db, adminId, collectionId, input.data));
}

// "3:1, 7, 30:2" -> 3 days for 1 pack, 7 for 1, 30 for 2: up to 50 milestones,
// each a different number of days. Empty: no bonus pack.
const milestones = z.string().transform((value, context) => {
  const entries = value.replace(/\s*:\s*/g, ':').split(/[\s,;]+/).filter(Boolean);
  const rewards = entries.flatMap((entry) => {
    const match = /^(\d{1,4})(?::(\d{1,3}))?$/.exec(entry);
    return match ? [{ days: Number(match[1]), packs: Number(match[2] ?? 1) }] : [];
  });
  const valid = rewards.filter((reward) => reward.days >= 1 && reward.days <= 3650 && reward.packs >= 1 && reward.packs <= 100);
  if (entries.length > 50 || valid.length !== entries.length || new Set(valid.map((reward) => reward.days)).size !== valid.length) {
    context.addIssue({ code: 'custom', message: 'milestones' });
  }
  return valid;
});

export async function saveStreakRewards(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = z.object({ milestones }).safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateStreakRewards(db, adminId, collectionId, input.data.milestones));
}

const resaleSchema = z.object(
  Object.fromEntries(RARITIES.map((rarity) => [rarity, count(0, 1_000_000)])) as Record<Rarity, ReturnType<typeof count>>,
);

export async function saveResaleValues(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = resaleSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateResaleValues(db, adminId, collectionId, input.data));
}

// "0,25" (percent, French or English decimal mark, up to 4 decimals) -> 2500 parts per million
const percent = z
  .string()
  .trim()
  .regex(/^\d{1,3}([.,]\d{1,4})?$/)
  .transform((value) => Math.round(Number(value.replace(',', '.')) * 10_000));

const oddsSchema = z.object({
  ...(Object.fromEntries(RARITIES.map((rarity) => [rarity, percent])) as Record<Rarity, typeof percent>),
  validFrom: z.string().transform((value, context) => {
    const date = fromParisDateTime(value);
    if (!date) context.addIssue({ code: 'custom', message: 'date' });
    return date ?? new Date(0);
  }),
});

export async function saveOdds(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = oddsSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  const { validFrom, ...odds } = input.data;
  return run((collectionId, adminId) => publishOdds(db, adminId, collectionId, odds as OddsSet, validFrom, new Date()));
}

// A checkbox sends "on" when checked, nothing otherwise
const toggle = z
  .string()
  .optional()
  .transform((value) => value === 'on');

// "24, 48, 72" -> [24, 48, 72]: one to six durations of up to two weeks
const durations = z.string().transform((value, context) => {
  const list = value.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (list.length < 1 || list.length > 6 || !list.every((hours) => Number.isInteger(hours) && hours >= 1 && hours <= 14 * 24)) {
    context.addIssue({ code: 'custom', message: 'durations' });
  }
  return [...new Set(list)].sort((a, b) => a - b);
});

const marketSchema = z.object({
  tradesEnabled: toggle,
  auctionsEnabled: toggle,
  tradeExpiryHours: count(1, 30 * 24),
  tradeMaxCards: count(1, 50),
  auctionDurationsHours: durations,
  auctionFeePercent: count(0, 50),
  bidIncrementPercent: count(1, 50),
  auctionExtensionMinutes: count(0, 60),
  maxActiveAuctions: count(1, 100),
});

export async function saveMarketRules(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = marketSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateMarketRules(db, adminId, collectionId, input.data));
}

const pricesSchema = z.object(
  Object.fromEntries(
    RARITIES.flatMap((rarity) => [
      [`${rarity}Min`, count(1, 10_000_000)],
      [`${rarity}Max`, count(1, 10_000_000)],
    ]),
  ) as Record<`${Rarity}${'Min' | 'Max'}`, ReturnType<typeof count>>,
);

export async function saveMarketPrices(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = pricesSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  const prices = Object.fromEntries(
    RARITIES.map((rarity) => [rarity, { min: input.data[`${rarity}Min`], max: input.data[`${rarity}Max`] }]),
  ) as Record<Rarity, { min: number; max: number }>;
  return run((collectionId, adminId) => updateMarketPrices(db, adminId, collectionId, prices));
}

const challengeRulesSchema = z.object({
  challengesPerWeek: count(0, 10),
  challengeBonusPacks: count(0, 20),
});

/** The weekly challenges: how many a week, and the bonus packs for claiming them all. */
export async function saveChallengeRules(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = challengeRulesSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateGameRules(db, adminId, collectionId, input.data));
}

// Every rarity but the rarest, which has nothing above it; 0 closes a rarity's fusion
const FUSIBLE = RARITIES.slice(1);
const fusionSchema = z.object(
  Object.fromEntries(FUSIBLE.map((rarity) => [rarity, count(0, 1000)])) as Record<Rarity, ReturnType<typeof count>>,
);

export async function saveFusionCosts(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = fusionSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  const costs = { ...input.data, [RARITIES[0]]: 0 } as Record<Rarity, number>;
  return run((collectionId, adminId) => updateFusionCosts(db, adminId, collectionId, costs));
}

// One row per challenge of the catalogue: "threshold-12", "reward-12", "active-12"
const challengeRow = z.object({
  id: z.coerce.number().int().positive(),
  threshold: count(1, 100_000),
  rewardCoins: count(0, 100_000),
  active: z.boolean(),
});

export async function saveChallenges(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const ids = form.getAll('id').map(String);
  const rows = ids.map((id) =>
    challengeRow.safeParse({
      id,
      threshold: form.get(`threshold-${id}`),
      rewardCoins: form.get(`reward-${id}`),
      active: form.get(`active-${id}`) === 'on',
    }),
  );
  if (ids.length === 0 || ids.length > 200 || rows.some((row) => !row.success)) return { error: 'invalid' };
  const changes = rows.map((row) => row.data!);
  return run((collectionId, adminId) => updateChallenges(db, adminId, collectionId, changes));
}

const miniGameSchema = z.object({
  riddleCoinsFirst: count(0, 10_000),
  riddleCoinsSecond: count(0, 10_000),
  riddleCoinsThird: count(0, 10_000),
  geoRoundsPerDay: count(1, 20),
  geoPointsPerCoin: count(1, 1_000_000),
  minigameRoundSeconds: count(10, 600),
});

/** The two daily mini-games: the riddle's coins by try, the map game's photos and coins, the time a step lasts. */
export async function saveMiniGameRules(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = miniGameSchema.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => updateGameRules(db, adminId, collectionId, input.data));
}

/** The rotation's share of a draw made among the featured monuments (0 stops the rotation). */
export async function saveFeaturedShare(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = z.object({ featuredSharePerMillion: percent }).safeParse(Object.fromEntries(form));
  if (!input.success || input.data.featuredSharePerMillion > 1_000_000) return { error: 'invalid' };
  return run((collectionId, adminId) => updateGameRules(db, adminId, collectionId, input.data));
}

// "unesco", "region:Bretagne" or "department:21"
const theme = z.string().transform((value, context) => {
  if (value === 'unesco') return { kind: 'unesco' as const, value: null };
  const match = /^(region|department):(.{1,100})$/.exec(value);
  if (!match) {
    context.addIssue({ code: 'custom', message: 'theme' });
    return { kind: 'unesco' as const, value: null };
  }
  return { kind: match[1] as 'region' | 'department', value: match[2] };
});

const planSchema = z.object({ week: z.iso.date(), theme, share: percent });

/** Plans a week's featured theme, or changes a week planned that hasn't begun. */
export async function planFeatured(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = planSchema.safeParse(Object.fromEntries(form));
  if (!input.success || input.data.share > 1_000_000) return { error: 'invalid' };
  const { week, theme: chosen, share } = input.data;
  return run((collectionId, adminId) =>
    planFeaturedWeek(db, adminId, collectionId, { week, ...chosen, sharePerMillion: share }, new Date()),
  );
}

/** Gives a planned week back to the rotation. */
export async function cancelFeatured(_: RulesState, form: FormData): Promise<RulesState> {
  await requireAdmin();
  const input = z.object({ week: z.iso.date() }).safeParse(Object.fromEntries(form));
  if (!input.success) return { error: 'invalid' };
  return run((collectionId, adminId) => cancelFeaturedWeek(db, adminId, collectionId, input.data.week, new Date()));
}
