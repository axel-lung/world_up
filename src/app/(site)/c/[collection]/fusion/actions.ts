'use server';

import { RedirectType, redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/db';
import { type Fusion, fuseDuplicates } from '@/lib/game/fusions';
import { GameError } from '@/lib/game/game-error';
import { gamePath } from '@/lib/game/paths';
import { getActiveCollection } from '@/lib/game/rules';
import { RARITIES } from '@/lib/rarity';
import { requireSession } from '@/lib/session';

const fuseSchema = z.object({
  collection: z.string().max(64),
  rarity: z.enum(RARITIES),
  key: z.uuid(),
});

/**
 * Fuses spare copies of a rarity, then goes back to the fusion page with the
 * card obtained (or the refusal) in its address. The form carries a key
 * generated when the page was rendered: sent twice, it fuses once.
 */
export async function fuseAction(form: FormData): Promise<void> {
  const input = fuseSchema.safeParse(Object.fromEntries(form));
  if (!input.success) redirect('/');
  const collection = await getActiveCollection(input.data.collection);
  if (!collection) redirect('/');
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.fusion);

  let outcome: Fusion | GameError;
  try {
    outcome = await fuseDuplicates(db, {
      userId: user.id,
      collectionId: collection.id,
      rarity: input.data.rarity,
      idempotencyKey: input.data.key,
      now: new Date(),
    });
  } catch (error) {
    if (!(error instanceof GameError)) throw error;
    outcome = error;
  }
  const params = new URLSearchParams();
  if (outcome instanceof GameError) {
    params.set('error', outcome.code);
  } else {
    params.set('fusion', String(outcome.fusionId));
    if (outcome.wished) params.set('wished', '1');
  }
  redirect(`${paths.fusion}?${params}`, RedirectType.replace);
}
