import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openPractice, sealPractice } from './practice-token';

describe('practice tokens', () => {
  beforeEach(() => vi.stubEnv('AUTH_SECRET', 'test-secret'));
  afterEach(() => vi.unstubAllEnvs());
  const now = new Date('2026-12-08T10:00:00Z');

  it('give back the round they hold, and nothing readable', () => {
    const token = sealPractice({ c: 42, d: [1, 2, 3] }, now);
    expect(token).not.toContain('42');
    expect(openPractice(token, now)).toEqual({ c: 42, d: [1, 2, 3] });
  });

  it('refuse a token altered or expired', () => {
    const token = sealPractice({ c: 42 }, now);
    const middle = Math.floor(token.length / 2);
    const altered = token.slice(0, middle) + (token[middle] === 'A' ? 'B' : 'A') + token.slice(middle + 1);
    expect(openPractice(altered, now)).toBeNull();
    expect(openPractice(token, new Date(now.getTime() + 7 * 3_600_000))).toBeNull();
    expect(openPractice('not-a-token', now)).toBeNull();
  });
});
