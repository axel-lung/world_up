import { describe, expect, it } from 'vitest';
import { allowBetaAttempt, betaEmailSchema } from './beta-signups';

describe('betaEmailSchema', () => {
  it('trims and lowercases the address', () => {
    expect(betaEmailSchema.parse('  Jeanne.Martin@Gmail.com ')).toBe('jeanne.martin@gmail.com');
  });

  it('rejects what is not an address', () => {
    expect(betaEmailSchema.safeParse('jeanne').success).toBe(false);
    expect(betaEmailSchema.safeParse(null).success).toBe(false);
    expect(betaEmailSchema.safeParse(`${'a'.repeat(250)}@x.fr`).success).toBe(false);
  });
});

describe('allowBetaAttempt', () => {
  it('allows 5 sign-ups an hour per client, then refuses until the window ends', () => {
    const now = Date.now();
    const client = `test-${now}`;
    for (let i = 0; i < 5; i++) expect(allowBetaAttempt(client, now)).toBe(true);
    expect(allowBetaAttempt(client, now)).toBe(false);
    expect(allowBetaAttempt(`${client}-other`, now)).toBe(true);
    expect(allowBetaAttempt(client, now + 60 * 60 * 1000)).toBe(true);
  });
});
