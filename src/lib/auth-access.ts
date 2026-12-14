// Which of Better Auth's endpoints exist on this site, and which sessions may
// call them. Both lists say what is allowed: an endpoint that isn't here, or
// that a new version of Better Auth brings, answers 404 until the site needs it.
// Paths are the routes' patterns, as the hooks get them (ctx.path).

/** Open to visitors, or to any session of the account. */
const OPEN = new Set([
  '/sign-up/email',
  '/sign-in/email',
  '/sign-in/social',
  '/callback/:id',
  '/sign-out',
  '/get-session',
  '/verify-email',
  '/request-password-reset',
  '/reset-password/:token',
  '/reset-password',
  '/update-user',
]);

/**
 * Refused to a session opened without the second factor once the account has
 * one. Google and an old session sign such an account in without its code:
 * good enough to play, never to get around the second factor. Deleting the
 * account counts, since whoever holds its mailbox could sign it up again, then
 * set up a second factor of their own.
 */
const SECOND_FACTOR = new Set([
  '/change-password',
  '/delete-user',
  '/two-factor/enable',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
]);

/** Answered before any session exists: the code itself is what opens one. */
const OPENS_SESSION = new Set(['/two-factor/verify-totp', '/two-factor/verify-backup-code']);

export type EndpointRefusal = 'absent' | 'signedOut' | 'secondFactor';

export interface EndpointSession {
  /** The back-office account: the only one that may set up a second factor. */
  admin: boolean;
  twoFactorEnabled: boolean;
  twoFactorVerified: boolean;
}

/** Whether the endpoint needs to know the session before it runs. */
export const needsSecondFactor = (path: string): boolean => SECOND_FACTOR.has(path);

/** Why a request to this endpoint is refused, or null when it may run. */
export function endpointRefusal(path: string, session: EndpointSession | null): EndpointRefusal | null {
  if (OPEN.has(path)) return null;
  if (!SECOND_FACTOR.has(path)) return 'absent';
  if (!session) return OPENS_SESSION.has(path) ? null : 'signedOut';
  // Players are offered none, and the alerts take a code for the administrator's
  if (!session.admin && path.startsWith('/two-factor/')) return 'absent';
  return session.twoFactorEnabled && !session.twoFactorVerified ? 'secondFactor' : null;
}
