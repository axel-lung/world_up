'use server';

import { z } from 'zod';
import { db } from '@/db';
import { requireSession } from '@/lib/session';
import { GameError, type GameErrorCode } from './game-error';
import { checkPracticeGeo, type GeoRoundResult, guessGeo, newPracticeGeo } from './geo-games';
import { gamePath } from './paths';
import { checkPracticeRiddle, guessRiddle, newPracticeRiddle, type PracticeRound, type RiddleAnswer } from './riddles';
import { getActiveCollection } from './rules';

// The mini-games' moves (decided on 2026-12-08), called by the pages'
// client components. Every export of a 'use server' file is callable from the
// browser: each checks the session and its input again. The server decides:
// the browser never learns a monument before it is answered.

type Failure = { ok: false; error: GameErrorCode | 'server' };

async function playerIn(slug: string, back: (paths: ReturnType<typeof gamePath>) => string) {
  const collection = await getActiveCollection(slug);
  if (!collection) return null;
  const { user } = await requireSession(back(gamePath(collection.slug)));
  return { collection, user };
}

async function attempt<T>(work: () => Promise<T>): Promise<T | Failure> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof GameError) return { ok: false, error: error.code };
    throw error;
  }
}

const slug = z.string().max(64);
const day = z.iso.date();
const token = z.string().min(20).max(2048);

export type RiddleGuessResult = { ok: true; correct: boolean; coins: number } | Failure;

/** An answer to today's riddle. The page is drawn again afterwards, with the new detail or the monument. */
export async function guessRiddleAction(input: { collection: string; day: string; cardId: number }): Promise<RiddleGuessResult> {
  const parsed = z.object({ collection: slug, day, cardId: z.number().int().positive() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'server' };
  const player = await playerIn(parsed.data.collection, (paths) => paths.riddle);
  if (!player) return { ok: false, error: 'server' };
  return attempt(async () => {
    const outcome = await guessRiddle(db, {
      userId: player.user.id,
      collectionId: player.collection.id,
      day: parsed.data.day,
      cardId: parsed.data.cardId,
      now: new Date(),
    });
    return { ok: true as const, ...outcome };
  });
}

export type PracticeRiddleResult = ({ ok: true } & PracticeRound) | Failure;

/** A new practice riddle. */
export async function newPracticeRiddleAction(input: { collection: string }): Promise<PracticeRiddleResult> {
  const parsed = z.object({ collection: slug }).safeParse(input);
  const player = parsed.success ? await playerIn(parsed.data.collection, (paths) => paths.riddlePractice) : null;
  if (!player) return { ok: false, error: 'server' };
  const round = await newPracticeRiddle(player.collection.id, new Date());
  return round ? { ok: true, ...round } : { ok: false, error: 'server' };
}

export type PracticeRiddleGuess = { ok: true; correct: boolean; answer: RiddleAnswer | null } | Failure;

/** An answer to a practice riddle: right or wrong, and the monument once right. */
export async function guessPracticeRiddleAction(input: { collection: string; token: string; cardId: number }): Promise<PracticeRiddleGuess> {
  const parsed = z.object({ collection: slug, token, cardId: z.number().int().positive() }).safeParse(input);
  const player = parsed.success ? await playerIn(parsed.data.collection, (paths) => paths.riddlePractice) : null;
  if (!parsed.success || !player) return { ok: false, error: 'server' };
  const outcome = await checkPracticeRiddle(parsed.data.token, parsed.data.cardId, new Date());
  return outcome ? { ok: true, ...outcome } : { ok: false, error: 'practiceExpired' };
}

const point = { lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) };

export type GeoGuessResult = ({ ok: true; coins: number; last: boolean } & GeoRoundResult) | Failure;

/** Places today's next photo on the map. */
export async function guessGeoAction(input: {
  collection: string;
  day: string;
  position: number;
  lat: number;
  lon: number;
}): Promise<GeoGuessResult> {
  const parsed = z.object({ collection: slug, day, position: z.number().int().min(1).max(50), ...point }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'server' };
  const player = await playerIn(parsed.data.collection, (paths) => paths.geo);
  if (!player) return { ok: false, error: 'server' };
  return attempt(async () => {
    const outcome = await guessGeo(db, {
      userId: player.user.id,
      collectionId: player.collection.id,
      day: parsed.data.day,
      position: parsed.data.position,
      latitude: parsed.data.lat,
      longitude: parsed.data.lon,
      now: new Date(),
    });
    return { ok: true as const, ...outcome };
  });
}

export type PracticeGeoResult = { ok: true; token: string } | Failure;

/** A new practice photo. */
export async function newPracticeGeoAction(input: { collection: string }): Promise<PracticeGeoResult> {
  const parsed = z.object({ collection: slug }).safeParse(input);
  const player = parsed.success ? await playerIn(parsed.data.collection, (paths) => paths.geoPractice) : null;
  if (!player) return { ok: false, error: 'server' };
  const sealed = await newPracticeGeo(player.collection.id, new Date());
  return sealed ? { ok: true, token: sealed } : { ok: false, error: 'server' };
}

export type PracticeGeoGuess = ({ ok: true } & Omit<GeoRoundResult, 'position'>) | Failure;

/** Places a practice photo: the distance, the points and the monument. */
export async function guessPracticeGeoAction(input: { collection: string; token: string; lat: number; lon: number }): Promise<PracticeGeoGuess> {
  const parsed = z.object({ collection: slug, token, ...point }).safeParse(input);
  const player = parsed.success ? await playerIn(parsed.data.collection, (paths) => paths.geoPractice) : null;
  if (!parsed.success || !player) return { ok: false, error: 'server' };
  const outcome = await checkPracticeGeo(parsed.data.token, parsed.data.lat, parsed.data.lon, new Date());
  return outcome ? { ok: true, ...outcome } : { ok: false, error: 'practiceExpired' };
}
