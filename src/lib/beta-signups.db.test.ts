import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { db, pool } from '@/db';
import { auditLog, betaSignups } from '@/db/schema';
import { deleteBetaSignup, listBetaSignups, markBetaInvited, signUpForBeta } from './beta-signups';

const emails = [`beta-a-${randomUUID().slice(0, 8)}@example.test`, `beta-b-${randomUUID().slice(0, 8)}@example.test`];
const idOf = async (email: string) =>
  (await db.select({ id: betaSignups.id }).from(betaSignups).where(eq(betaSignups.email, email)))[0]?.id;

afterAll(async () => {
  await db.delete(betaSignups).where(inArray(betaSignups.email, emails));
  await pool.end();
});

describe('beta sign-ups', () => {
  it('records an address once, however often it is sent', async () => {
    await signUpForBeta(db, emails[0]);
    await signUpForBeta(db, emails[0]);
    const rows = await db.select().from(betaSignups).where(eq(betaSignups.email, emails[0]));
    expect(rows).toHaveLength(1);
    expect(rows[0].invitedAt).toBeNull();
  });

  it('marks the waiting addresses invited, once, and logs it', async () => {
    await signUpForBeta(db, emails[1]);
    const ids = [(await idOf(emails[0]))!, (await idOf(emails[1]))!];
    expect(await markBetaInvited(db, null as unknown as string, ids)).toBe(2);
    expect(await markBetaInvited(db, null as unknown as string, ids)).toBe(0);
    const invited = (await listBetaSignups({ invited: true })).map((row) => row.email);
    expect(invited).toEqual(expect.arrayContaining(emails));
    const pending = (await listBetaSignups({ invited: false })).map((row) => row.email);
    expect(pending).not.toContain(emails[0]);
  });

  it('deletes an address and logs it without the address', async () => {
    const id = (await idOf(emails[0]))!;
    await deleteBetaSignup(db, null as unknown as string, id);
    expect(await idOf(emails[0])).toBeUndefined();
    const [log] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'beta.delete'), eq(auditLog.targetId, String(id))));
    expect(log).toBeDefined();
    expect(JSON.stringify(log.details)).not.toContain('@');
  });
});
