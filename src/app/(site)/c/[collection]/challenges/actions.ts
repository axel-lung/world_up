'use server';

import { RedirectType, redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/db';
import { type ChallengeClaim, claimChallenge } from '@/lib/game/challenges';
import { GameError } from '@/lib/game/game-error';
import { gamePath } from '@/lib/game/paths';
import { getActiveCollection } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';

const claimSchema = z.object({
  collection: z.string().max(64),
  week: z.iso.date(),
  position: z.coerce.number().int().min(1).max(100),
});

/**
 * Claims a challenge done, then goes back to the challenges with what it gave
 * in the address. A challenge pays once: the same form sent twice gives
 * nothing more.
 */
export async function claimChallengeAction(form: FormData): Promise<void> {
  const input = claimSchema.safeParse(Object.fromEntries(form));
  if (!input.success) redirect('/');
  const collection = await getActiveCollection(input.data.collection);
  if (!collection) redirect('/');
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.challenges);

  let outcome: ChallengeClaim | GameError;
  try {
    outcome = await claimChallenge(db, {
      userId: user.id,
      collectionId: collection.id,
      week: input.data.week,
      position: input.data.position,
      now: new Date(),
    });
  } catch (error) {
    if (!(error instanceof GameError)) throw error;
    outcome = error;
  }
  const params = new URLSearchParams();
  if (outcome instanceof GameError) {
    params.set('error', outcome.code);
  } else if (!outcome.repeated) {
    params.set('coins', String(outcome.coins));
    if (outcome.bonusPacks > 0) params.set('packs', String(outcome.bonusPacks));
  }
  const search = params.toString();
  redirect(search ? `${paths.challenges}?${search}` : paths.challenges, RedirectType.replace);
}
