import { createAttemptLimit } from './attempt-limit';
import type { EmailJob } from './email';

// Limits per e-mail address, on top of Better Auth's limits per IP (auth.ts):
// they hold when the requests come from many IPs. They count an address whether
// it has an account or not, so a refusal tells nothing about accounts.

const HOUR_MS = 60 * 60 * 1000;

/**
 * One mailbox whatever its spelling: the same rule as users.email_normalized
 * (lowercase, no "+tag", no dots for Gmail).
 */
export function mailboxOf(email: string): string {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf('@');
  if (at < 0) return address;
  const domain = address.slice(at + 1);
  const local = address.slice(0, at).split('+')[0];
  return domain === 'gmail.com' || domain === 'googlemail.com'
    ? `${local.replaceAll('.', '')}@gmail.com`
    : `${local}@${domain}`;
}

// Twice what one IP may try in 15 minutes: a player alone meets the IP's limit
// first. Keyed on the exact address, the one a password belongs to.
const signIns = createAttemptLimit({ max: 20, windowMs: HOUR_MS });
const signInKey = (email: string) => email.trim().toLowerCase();

export const allowSignIn = (email: string, now?: number) => signIns.allow(signInKey(email), now);
/** After a successful sign-in or a password reset: only failures in a row add up. */
export const clearSignIns = (email: string) => signIns.clear(signInKey(email));

const signUps = createAttemptLimit({ max: 5, windowMs: HOUR_MS });
export const allowSignUp = (email: string, now?: number) => signUps.allow(mailboxOf(email), now);

// Every way to have an e-mail sent to somebody else's address ends here: a
// signup, a new link, a forgotten password, signing in before confirming.
const hourlyEmails = createAttemptLimit({ max: 5, windowMs: HOUR_MS });
const dailyEmails = createAttemptLimit({ max: 15, windowMs: 24 * HOUR_MS });

/** Counted per template, so that unwanted signups can't hold back a password reset. */
export function allowAccountEmail({ template, to }: Pick<EmailJob, 'template' | 'to'>, now?: number): boolean {
  const key = `${template}:${mailboxOf(to)}`;
  return hourlyEmails.allow(key, now) && dailyEmails.allow(key, now);
}
