import { describe, expect, it } from 'vitest';
import { allowAccountEmail, allowSignIn, allowSignUp, clearSignIns, mailboxOf } from './auth-limits';

const HOUR = 60 * 60 * 1000;
const now = Date.now();
const times = (count: number, attempt: () => boolean) => Array.from({ length: count }, attempt);

describe('mailboxOf', () => {
  it('follows the same rule as users.email_normalized', () => {
    expect(mailboxOf(' Jean.Dupont+jeu@GoogleMail.com ')).toBe('jeandupont@gmail.com');
    expect(mailboxOf('Jean.Dupont+jeu@example.fr')).toBe('jean.dupont@example.fr');
  });
});

describe('limits per address', () => {
  it('refuses the 21st failed sign-in within an hour, until the window ends', () => {
    const attempt = () => allowSignIn('window@example.test', now);
    expect(times(20, attempt)).not.toContain(false);
    expect(attempt()).toBe(false);
    expect(allowSignIn('WINDOW@example.test', now)).toBe(false);
    expect(allowSignIn('someone-else@example.test', now)).toBe(true);
    expect(allowSignIn('window@example.test', now + HOUR)).toBe(true);
  });

  it('starts again after a successful sign-in', () => {
    times(21, () => allowSignIn('clear@example.test', now));
    clearSignIns('Clear@example.test');
    expect(allowSignIn('clear@example.test', now)).toBe(true);
  });

  it('counts the signups of one mailbox together, whatever the tag', () => {
    expect([1, 2, 3, 4, 5].map((n) => allowSignUp(`box+${n}@example.test`, now))).not.toContain(false);
    expect(allowSignUp('box+6@example.test', now)).toBe(false);
  });

  it('sends 5 e-mails of one kind an hour and 15 a day to a mailbox', () => {
    const send = (at: number) => allowAccountEmail({ template: 'verifyEmail', to: 'mail@example.test' }, at);
    for (const hour of [0, 1, 2]) {
      expect(times(5, () => send(now + hour * HOUR))).not.toContain(false);
      expect(send(now + hour * HOUR)).toBe(false);
    }
    expect(send(now + 3 * HOUR)).toBe(false);
    expect(allowAccountEmail({ template: 'resetPassword', to: 'mail@example.test' }, now)).toBe(true);
    expect(send(now + 24 * HOUR)).toBe(true);
  });
});
