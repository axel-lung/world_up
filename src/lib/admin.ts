import { notFound, redirect } from 'next/navigation';
import { isAdminEmail } from './admin-email';
import { getSession, type Session } from './session';

// The back-office belongs to one account, the one whose e-mail is ADMIN_EMAIL,
// and only to its sessions opened with a second factor, for a working day: a
// player's session lasts a month, too long for a stolen cookie to open this.
const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;

/**
 * Where a session stands with the back-office: null for anyone but the admin;
 * "enroll" before the authenticator app is set up; "reauthenticate" for a
 * session opened without the code (with Google, or before the app was set up)
 * or more than 12 hours ago; "granted" otherwise.
 */
export function adminStatus(session: Session | null, now = new Date()): 'granted' | 'enroll' | 'reauthenticate' | null {
  if (!session || !isAdminEmail(session.user.email)) return null;
  if (!session.user.twoFactorEnabled) return 'enroll';
  const recent = now.getTime() - new Date(session.session.createdAt).getTime() < ADMIN_SESSION_MS;
  return session.session.twoFactorVerified && recent ? 'granted' : 'reauthenticate';
}

/**
 * For back-office pages and server actions: sends visitors to the login page,
 * shows a 404 to players, and sends the admin to /admin/two-factor until the
 * session has passed the second factor.
 */
export async function requireAdmin(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect('/login?next=%2Fadmin');
  const status = adminStatus(session);
  if (!status) notFound();
  if (status !== 'granted') redirect('/admin/two-factor');
  return session;
}
