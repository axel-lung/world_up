import { describe, expect, it } from 'vitest';
import { endpointRefusal } from './auth-access';

const player = { admin: false, twoFactorEnabled: false, twoFactorVerified: false };
// The administrator: before setting up the app, then without its code, and with it
const notSetUp = { ...player, admin: true };
const withoutCode = { ...notSetUp, twoFactorEnabled: true };
const withCode = { ...withoutCode, twoFactorVerified: true };

describe('endpointRefusal', () => {
  it.each(['/sign-in/email', '/callback/:id', '/get-session', '/update-user'])('lets anyone call %s', (path) => {
    for (const session of [null, player, notSetUp, withoutCode, withCode]) expect(endpointRefusal(path, session)).toBeNull();
  });

  it.each([
    // What gets around a second factor...
    '/two-factor/get-totp-uri',
    '/two-factor/disable',
    '/two-factor/generate-backup-codes',
    '/two-factor/send-otp',
    '/two-factor/verify-otp',
    // ...and what the site has no use for
    '/link-social',
    '/verify-password',
    '/update-session',
    '/list-sessions',
    '/an-endpoint-of-a-later-version',
  ])('has no %s, even for a session that passed the second factor', (path) => {
    for (const session of [null, player, notSetUp, withoutCode, withCode]) expect(endpointRefusal(path, session)).toBe('absent');
  });

  it.each(['/change-password', '/delete-user', '/two-factor/enable'])('keeps %s for a session that passed the second factor', (path) => {
    expect(endpointRefusal(path, null)).toBe('signedOut');
    expect(endpointRefusal(path, notSetUp)).toBeNull();
    expect(endpointRefusal(path, withoutCode)).toBe('secondFactor');
    expect(endpointRefusal(path, withCode)).toBeNull();
  });

  it.each(['/two-factor/verify-totp', '/two-factor/verify-backup-code'])('takes a code on %s before any session exists', (path) => {
    expect(endpointRefusal(path, null)).toBeNull();
    expect(endpointRefusal(path, notSetUp)).toBeNull();
    expect(endpointRefusal(path, withoutCode)).toBe('secondFactor');
  });

  it('lets a player change the password and delete the account, but set up no second factor', () => {
    for (const path of ['/change-password', '/delete-user']) expect(endpointRefusal(path, player)).toBeNull();
    for (const path of ['/two-factor/enable', '/two-factor/verify-totp', '/two-factor/verify-backup-code']) {
      expect(endpointRefusal(path, player)).toBe('absent');
    }
  });
});
