import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { users } from '@/db/schema';
import { getAuth } from './auth';
import { enqueueEmail } from './job-queue';

// The limits per e-mail address, through Better Auth's HTTP handler: each
// request comes from an IP of its own, so the limits per IP never apply.

vi.mock('./job-queue', () => ({ enqueueEmail: vi.fn() }));

const APP_URL = process.env.APP_URL ?? 'http://localhost:3000';
const PASSWORD = 'patrimoine-test-2026';
const tag = randomUUID().slice(0, 8);
const email = `limits-${tag}@example.test`;
let requests = 0;

beforeAll(() => {
  // Read when the auth instance is built, on its first use below
  vi.stubEnv('NODE_ENV', 'production');
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.delete(users).where(eq(users.email, email));
});

function post(path: string, body: Record<string, unknown>) {
  requests += 1;
  return getAuth().handler(
    new Request(`${APP_URL}/api/auth${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: APP_URL,
        'X-Forwarded-For': `10.1.${Math.floor(requests / 250)}.${(requests % 250) + 1}`,
      },
      body: JSON.stringify(body),
    }),
  );
}

const signUp = () =>
  post('/sign-up/email', {
    email,
    password: PASSWORD,
    name: `l-${randomUUID().slice(0, 8)}`,
    birthDate: '1990-05-17',
    acceptTerms: true,
  });
const signIn = (password: string, address = email) => post('/sign-in/email', { email: address, password });

async function statuses(count: number, send: () => Promise<Response>) {
  const seen: number[] = [];
  for (let i = 0; i < count; i++) seen.push((await send()).status);
  return seen;
}

describe('limits per e-mail address, from many IPs', () => {
  it('refuses the 6th signup of an address', async () => {
    expect(await statuses(6, signUp)).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('stops e-mailing an unconfirmed address, with the same answer', async () => {
    vi.mocked(enqueueEmail).mockClear();
    // The signup sent the first of the five confirmation links
    expect(await statuses(6, () => signIn(PASSWORD))).toEqual(Array(6).fill(403));
    expect(enqueueEmail).toHaveBeenCalledTimes(4);
  });

  it('refuses the 21st failed sign-in, and a successful one starts the count again', async () => {
    await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
    // 6 attempts above
    expect(await statuses(13, () => signIn('wrong-password'))).toEqual(Array(13).fill(401));
    expect((await signIn(PASSWORD)).status).toBe(200);
    expect(await statuses(21, () => signIn('wrong-password'))).toEqual([...Array(20).fill(401), 429]);
    expect((await signIn(PASSWORD)).status).toBe(429);
  }, 30_000);

  it('answers the same for an address without an account', async () => {
    const unknown = `unknown-${tag}@example.test`;
    expect(await statuses(21, () => signIn('wrong-password', unknown))).toEqual([...Array(20).fill(401), 429]);
  }, 30_000);
});
