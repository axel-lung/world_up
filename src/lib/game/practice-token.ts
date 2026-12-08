import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { requireEnv } from '@/lib/env';

// The practice rounds of the mini-games (decided on 2026-12-08) keep nothing
// in the database: the round travels with the page as a token, encrypted
// (AES-256-GCM, a key derived from AUTH_SECRET), so that the page can't read
// the monument it hides. A practice round gives nothing, so a token played
// again does no harm; it still expires.

const PRACTICE_TOKEN_HOURS = 6;

function key(): Buffer {
  return createHash('sha256').update(`world-up:practice:${requireEnv('AUTH_SECRET')}`).digest();
}

/** A round as an opaque token, valid for a few hours. */
export function sealPractice<T extends object>(round: T, now: Date): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = JSON.stringify({ ...round, exp: now.getTime() + PRACTICE_TOKEN_HOURS * 3_600_000 });
  const sealed = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64url');
}

/** The round a token holds, or null when it was altered or has expired. */
export function openPractice<T extends object>(token: string, now: Date): T | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29 || token.length > 2048) return null;
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const body = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    const { exp, ...round } = JSON.parse(body) as { exp: number };
    return typeof exp === 'number' && exp > now.getTime() ? (round as T) : null;
  } catch {
    return null;
  }
}
