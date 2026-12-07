'use server';

import { headers } from 'next/headers';
import { db } from '@/db';
import { allowBetaAttempt, betaEmailSchema, signUpForBeta } from '@/lib/beta-signups';

export type BetaState = { error: 'invalid' | 'tooMany' } | { sent: string } | null;

/** A visitor asks to join the Play Store's closed beta with their Google account's address. */
export async function joinBeta(_: BetaState, form: FormData): Promise<BetaState> {
  const email = betaEmailSchema.safeParse(form.get('email'));
  if (!email.success) return { error: 'invalid' };
  // Traefik sets X-Forwarded-For; its first address is the client's
  const client = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!allowBetaAttempt(client)) return { error: 'tooMany' };
  await signUpForBeta(db, email.data);
  return { sent: email.data };
}
