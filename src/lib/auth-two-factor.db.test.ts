import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { sessions, users } from '@/db/schema';
import { getAuth } from './auth';
import { enqueueEmail } from './job-queue';
import { totp } from './totp-testing';

// The back-office account against someone who reads its mailbox: they can
// choose a new password and sign in with a Google account of the same address,
// but must not get past the second factor. Through Better Auth's HTTP handler,
// with Google's keys simulated.

vi.mock('./job-queue', () => ({ enqueueEmail: vi.fn() }));

const APP_URL = process.env.APP_URL ?? 'http://localhost:3000';
const tag = randomUUID().slice(0, 8);
const email = `admin-${tag}@example.test`;
const PASSWORD = 'owner-password-2026';
const STOLEN = 'thief-password-2026';
let secret: string;
let backupCodes: string[];

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };

function googleIdToken() {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = `${part({ alg: 'RS256', typ: 'JWT', kid: 'test-key' })}.${part({
    iss: 'https://accounts.google.com',
    aud: 'test-client',
    sub: `sub-${tag}`,
    iat: now,
    exp: now + 3600,
    email,
    email_verified: true,
  })}`;
  return `${head}.${createSign('RSA-SHA256').update(head).sign(privateKey).toString('base64url')}`;
}

/** A browser of its own: it keeps the cookies the server sets. */
function browser() {
  const jar = new Map<string, string>();
  async function send(path: string, body?: Record<string, unknown>) {
    const response = await getAuth().handler(
      new Request(`${APP_URL}/api/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_URL,
          Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
        },
        body: body && JSON.stringify(body),
      }),
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      if (/max-age=0/i.test(cookie)) jar.delete(name);
      else jar.set(name, value);
    }
    const text = await response.text();
    return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : null, cookies: jar };
  }
  return {
    send,
    async signInWithGoogle() {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ keys: [jwk] }));
      try {
        return await send('/sign-in/social', { provider: 'google', idToken: { token: googleIdToken() } });
      } finally {
        spy.mockRestore();
      }
    },
    /** Null when signed out; otherwise whether the session passed the second factor. */
    async verified(): Promise<boolean | null> {
      const { body } = await send('/get-session');
      return body ? body.session.twoFactorVerified : null;
    },
  };
}

const sentTemplates = () => vi.mocked(enqueueEmail).mock.calls.map(([job]) => job.template);

beforeAll(async () => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret');
  vi.stubEnv('ADMIN_EMAIL', email);

  // The owner signs up, then sets up the authenticator app
  const owner = browser();
  await owner.send('/sign-up/email', { email, password: PASSWORD, name: `a-${tag}`, birthDate: '1990-05-17', acceptTerms: true });
  await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
  await owner.send('/sign-in/email', { email, password: PASSWORD });
  const enrolled = await owner.send('/two-factor/enable', { password: PASSWORD });
  secret = new URL(enrolled.body.totpURI).searchParams.get('secret')!;
  backupCodes = enrolled.body.backupCodes;
  vi.mocked(enqueueEmail).mockClear();
  expect((await owner.send('/two-factor/verify-totp', { code: totp(secret) })).status).toBe(200);
  expect(await owner.verified()).toBe(true);
  expect(sentTemplates()).toEqual(['adminTwoFactor']);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.delete(users).where(eq(users.email, email));
});

beforeEach(() => vi.mocked(enqueueEmail).mockClear());

describe('the back-office account, for someone who reads its mailbox', () => {
  it('gives a new password, told to the owner, but no session without a code', async () => {
    const thief = browser();
    await thief.send('/request-password-reset', { email });
    const [job] = vi.mocked(enqueueEmail).mock.calls[0];
    const token = /reset-password\/([^?]+)/.exec(job.url)![1];
    expect((await thief.send('/reset-password', { token, newPassword: STOLEN })).status).toBe(200);
    expect(sentTemplates()).toEqual(['resetPassword', 'passwordChanged']);

    expect((await thief.send('/sign-in/email', { email, password: STOLEN })).body).toMatchObject({ twoFactorRedirect: true });
    expect(await thief.verified()).toBeNull();
  });

  it('lets Google open a session to play, which can do nothing to the second factor or the account', async () => {
    const thief = browser();
    expect((await thief.signInWithGoogle()).status).toBe(200);
    expect(await thief.verified()).toBe(false);

    for (const path of ['/two-factor/get-totp-uri', '/two-factor/disable', '/two-factor/generate-backup-codes', '/verify-password']) {
      expect((await thief.send(path, { password: STOLEN })).status, path).toBe(404);
    }
    expect((await thief.send('/two-factor/send-otp', {})).status).toBe(404);
    expect((await thief.send('/update-session', { twoFactorVerified: true })).status).toBe(404);

    const refused: [string, Record<string, unknown>][] = [
      ['/two-factor/enable', { password: STOLEN }],
      ['/two-factor/verify-totp', { code: '000000' }],
      ['/two-factor/verify-backup-code', { code: 'aaaaa-bbbbb' }],
      ['/change-password', { currentPassword: STOLEN, newPassword: 'another-password-2026' }],
      ['/delete-user', {}],
      ['/delete-user', { password: STOLEN }],
    ];
    for (const [path, body] of refused) {
      const answer = await thief.send(path, body);
      expect([answer.status, answer.body?.code], path).toEqual([403, 'SECOND_FACTOR_REQUIRED']);
    }

    const [account] = await db.select({ enabled: users.twoFactorEnabled }).from(users).where(eq(users.email, email));
    expect(account).toEqual({ enabled: true });
    expect(await thief.verified()).toBe(false);
    // The game still answers
    expect((await thief.send('/update-user', { name: `b-${tag}` })).status).toBe(200);
  });

  it('warns the administrator of refused codes, once the password was right', async () => {
    const visitor = browser();
    for (let i = 0; i < 10; i++) expect((await visitor.send('/two-factor/verify-totp', { code: '000000' })).status).toBe(401);
    expect(sentTemplates()).toEqual([]);

    const thief = browser();
    await thief.send('/sign-in/email', { email, password: STOLEN });
    for (let i = 0; i < 5; i++) expect((await thief.send('/two-factor/verify-totp', { code: '000000' })).status).toBe(401);
    expect(sentTemplates()).toEqual(['adminSignInFailures']);
  });
});

describe('the back-office account, for its owner', () => {
  it('opens a session with the password and a code, told by e-mail, and never trusts a device', async () => {
    const owner = browser();
    await owner.send('/sign-in/email', { email, password: STOLEN });
    const answer = await owner.send('/two-factor/verify-totp', { code: totp(secret), trustDevice: true });
    expect(answer.status).toBe(200);
    expect(await owner.verified()).toBe(true);
    expect([...answer.cookies.keys()].filter((name) => name.includes('trust'))).toEqual([]);
    expect(sentTemplates()).toEqual(['adminSignIn']);
  });

  it('changes the password, which closes the other sessions and needs a code again for the back-office', async () => {
    const [owner, other] = [browser(), browser()];
    await owner.send('/sign-in/email', { email, password: STOLEN });
    await owner.send('/two-factor/verify-backup-code', { code: backupCodes[0] });
    expect(await owner.verified()).toBe(true);
    await other.signInWithGoogle();
    vi.mocked(enqueueEmail).mockClear();

    // Even when the request asks to keep them
    const body = { currentPassword: STOLEN, newPassword: PASSWORD, revokeOtherSessions: false };
    expect((await owner.send('/change-password', body)).status).toBe(200);
    expect(sentTemplates()).toEqual(['passwordChanged']);
    expect(await other.verified()).toBeNull();
    expect(await owner.verified()).toBe(false);
  });

  it('deletes the account from a session that passed the second factor only', async () => {
    const owner = browser();
    await owner.send('/sign-in/email', { email, password: PASSWORD });
    await owner.send('/two-factor/verify-backup-code', { code: backupCodes[1] });
    expect((await owner.send('/delete-user', { password: PASSWORD })).status).toBe(200);
    expect(await db.select().from(users).where(eq(users.email, email))).toEqual([]);
    expect(await db.select().from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(eq(users.email, email))).toEqual([]);
  });
});

describe('a player', () => {
  it('can store nothing but a pseudo in the profile, nor set up a second factor', async () => {
    const address = `player-${tag}@example.test`;
    const player = browser();
    await player.send('/sign-up/email', { email: address, password: PASSWORD, name: `p-${tag}`, birthDate: '1990-05-17', acceptTerms: true });
    await db.update(users).set({ emailVerified: true }).where(eq(users.email, address));
    await player.send('/sign-in/email', { email: address, password: PASSWORD });
    for (const field of [{ image: 'x'.repeat(10_000) }, { bannedAt: null }, { twoFactorEnabled: true }, { emailVerified: true }]) {
      expect((await player.send('/update-user', { name: `q-${tag}`, ...field })).status).toBe(400);
    }
    // Nor a second factor, whose codes would tell the administrator of sign-ins to the back-office
    vi.mocked(enqueueEmail).mockClear();
    for (const path of ['/two-factor/enable', '/two-factor/verify-totp', '/two-factor/verify-backup-code']) {
      expect((await player.send(path, { password: PASSWORD, code: '000000' })).status, path).toBe(404);
    }
    expect(sentTemplates()).toEqual([]);
    const [row] = await db.select({ name: users.name, image: users.image }).from(users).where(eq(users.email, address));
    await db.delete(users).where(eq(users.email, address));
    expect(row).toEqual({ name: `p-${tag}`, image: null });
  });
});
