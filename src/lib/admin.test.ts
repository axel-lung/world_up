import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminStatus } from './admin';
import { isAdminEmail } from './admin-email';
import type { Session } from './session';

const now = new Date('2026-12-14T20:00:00Z');

const session = (email: string, { enabled = false, verified = false, createdAt = now } = {}) =>
  ({ user: { email, twoFactorEnabled: enabled }, session: { twoFactorVerified: verified, createdAt } }) as unknown as Session;

describe('admin access', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('belongs to the ADMIN_EMAIL account only, whatever the case', () => {
    vi.stubEnv('ADMIN_EMAIL', ' Axel@Example.fr ');
    expect(isAdminEmail('axel@example.fr')).toBe(true);
    expect(isAdminEmail('player@example.fr')).toBe(false);
  });

  it('belongs to nobody without ADMIN_EMAIL', () => {
    vi.stubEnv('ADMIN_EMAIL', '');
    expect(isAdminEmail('')).toBe(false);
    expect(adminStatus(session(''))).toBeNull();
  });

  it('needs a session opened with a second factor', () => {
    vi.stubEnv('ADMIN_EMAIL', 'axel@example.fr');
    expect(adminStatus(null)).toBeNull();
    expect(adminStatus(session('player@example.fr', { enabled: true, verified: true }))).toBeNull();
    expect(adminStatus(session('axel@example.fr'), now)).toBe('enroll');
    expect(adminStatus(session('axel@example.fr', { verified: true }), now)).toBe('enroll');
    expect(adminStatus(session('axel@example.fr', { enabled: true }), now)).toBe('reauthenticate');
    expect(adminStatus(session('axel@example.fr', { enabled: true, verified: true }), now)).toBe('granted');
  });

  it('needs a session opened less than 12 hours ago', () => {
    vi.stubEnv('ADMIN_EMAIL', 'axel@example.fr');
    const opened = (iso: string) => session('axel@example.fr', { enabled: true, verified: true, createdAt: new Date(iso) });
    expect(adminStatus(opened('2026-12-14T08:00:01Z'), now)).toBe('granted');
    expect(adminStatus(opened('2026-12-14T08:00:00Z'), now)).toBe('reauthenticate');
  });
});
