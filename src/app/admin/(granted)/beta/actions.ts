'use server';

import { refresh } from 'next/cache';
import { z } from 'zod';
import { db } from '@/db';
import { requireAdmin } from '@/lib/admin';
import { deleteBetaSignup, markBetaInvited } from '@/lib/beta-signups';

const idSchema = z.coerce.number().int().positive();

/** "Marquer comme ajoutées": the addresses the page showed, now in the Play Console. */
export async function markInvitedAction(form: FormData): Promise<void> {
  const { user } = await requireAdmin();
  const ids = z.array(idSchema).max(10_000).safeParse(form.getAll('id'));
  if (!ids.success) return;
  await markBetaInvited(db, user.id, ids.data);
  refresh();
}

export async function deleteSignupAction(form: FormData): Promise<void> {
  const { user } = await requireAdmin();
  const id = idSchema.safeParse(form.get('id'));
  if (!id.success) return;
  await deleteBetaSignup(db, user.id, id.data);
  refresh();
}
