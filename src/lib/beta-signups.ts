import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Database, db } from '@/db';
import { auditLog, betaSignups } from '@/db/schema';

// The Play Store's closed beta: a visitor leaves the address of the Google
// account they use on the Play Store (/beta), the back-office copies the new
// ones into the Play Console's testers list (/admin/beta), and Google sends
// the testers the link to the app.

export const betaEmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/**
 * Records an address. Answers the same whether it was already there, so the
 * form tells nobody who signed up.
 */
export async function signUpForBeta(database: Database, email: string): Promise<void> {
  await database.insert(betaSignups).values({ email }).onConflictDoNothing({ target: betaSignups.email });
}

// Sign-ups per client address and window, in memory like Better Auth's limits
// (one web process): enough for a household, not for filling the list.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const attempts = new Map<string, { count: number; resetAt: number }>();

/** True when this client may sign up once more; counts the attempt. */
export function allowBetaAttempt(client: string, now = Date.now()): boolean {
  if (attempts.size > 10_000) {
    for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key);
  }
  const entry = attempts.get(client);
  if (!entry || entry.resetAt <= now) {
    attempts.set(client, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= MAX_PER_WINDOW;
}

export async function listBetaSignups({ invited }: { invited: boolean }) {
  return db
    .select({ id: betaSignups.id, email: betaSignups.email, createdAt: betaSignups.createdAt, invitedAt: betaSignups.invitedAt })
    .from(betaSignups)
    .where(invited ? isNotNull(betaSignups.invitedAt) : isNull(betaSignups.invitedAt))
    .orderBy(invited ? desc(betaSignups.invitedAt) : asc(betaSignups.createdAt));
}

export async function countPendingBetaSignups(): Promise<number> {
  const [{ pending }] = await db.select({ pending: count() }).from(betaSignups).where(isNull(betaSignups.invitedAt));
  return pending;
}

/**
 * Marks the given addresses as added to the Play Console, and logs it. Only
 * the ones still waiting: an address added since the page was shown stays.
 */
export async function markBetaInvited(database: Database, adminId: string, ids: number[]): Promise<number> {
  if (ids.length === 0) return 0;
  return database.transaction(async (tx) => {
    const marked = await tx
      .update(betaSignups)
      .set({ invitedAt: sql`now()` })
      .where(and(inArray(betaSignups.id, ids), isNull(betaSignups.invitedAt)))
      .returning({ id: betaSignups.id });
    if (marked.length > 0) {
      await tx.insert(auditLog).values({
        adminId,
        action: 'beta.invite',
        targetType: 'beta_signup',
        targetId: 'testers',
        details: { count: marked.length },
      });
    }
    return marked.length;
  });
}

/** Deletes an address (a tester's request, or the beta's end), and logs it without the address. */
export async function deleteBetaSignup(database: Database, adminId: string, id: number): Promise<void> {
  await database.transaction(async (tx) => {
    const deleted = await tx.delete(betaSignups).where(eq(betaSignups.id, id)).returning({ id: betaSignups.id });
    if (deleted.length === 0) return;
    await tx.insert(auditLog).values({ adminId, action: 'beta.delete', targetType: 'beta_signup', targetId: String(id) });
  });
}
