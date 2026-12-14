import { createBurstWatch } from './burst-watch';
import type { EmailJob } from './email';
import { enqueueEmail } from './job-queue';

// E-mails to ADMIN_EMAIL when something touches the site's security (decided on
// 2026-12-14): counts only, never a player's address. Counted in memory, like
// the limits they go with: there is one web process.

const HOUR_MS = 60 * 60 * 1000;

export type AdminAlert = 'adminSignIn' | 'adminTwoFactor' | 'adminSignInFailures' | 'signInFailures' | 'serverErrors' | 'backupMissing';

/** Queues an alert; false when it couldn't be. Never throws: an alert must not stop what it tells about. */
export async function alertAdmin(template: AdminAlert, details: Pick<EmailJob, 'count' | 'lines'> = {}): Promise<boolean> {
  const to = process.env.ADMIN_EMAIL?.trim();
  if (!to) return false;
  try {
    await enqueueEmail({ template, to, url: `${process.env.APP_URL ?? ''}/admin`, ...details });
    return true;
  } catch (error) {
    console.error(`Alert ${template} not queued:`, error instanceof Error ? error.message : 'unknown error');
    return false;
  }
}

// The back-office account has one owner: five failures within an hour are worth
// a look. The others' threshold is far above what the testers mistype.
const adminFailures = createBurstWatch({ threshold: 5, windowMs: HOUR_MS });
const allFailures = createBurstWatch({ threshold: 50, windowMs: HOUR_MS });

/** A password or a code was refused. */
export async function watchSignInFailure({ admin }: { admin: boolean }, now?: number): Promise<void> {
  const [ofAdmin, ofAll] = [admin ? adminFailures.add(now) : null, allFailures.add(now)];
  if (ofAdmin) await alertAdmin('adminSignInFailures', { count: ofAdmin });
  if (ofAll) await alertAdmin('signInFailures', { count: ofAll });
}
