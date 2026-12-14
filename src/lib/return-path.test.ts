import { describe, expect, it } from 'vitest';
import { safeReturnPath } from './return-path';

describe('safeReturnPath', () => {
  it.each(['/account', '/c/heritage/open?pack=1', '/', '/c/heritage?q=https://example.test//a', '/c/heritage?q=église'])('keeps the local path %s', (value) => {
    expect(safeReturnPath(value, '/account')).toBe(value);
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    // A browser drops tabs and line breaks from an address
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r\n/evil.example',
    '\t//evil.example',
    '/\t\\evil.example',
    '/.//evil.example',
    '/a/..//evil.example',
    '/%2e//evil.example',
    'javascript:alert(1)',
    'account',
    '',
  ])(
    'refuses %j',
    (value) => {
      expect(safeReturnPath(value, '/account')).toBe('/account');
    },
  );

  it('refuses a missing or repeated parameter', () => {
    expect(safeReturnPath(undefined, '/account')).toBe('/account');
    expect(safeReturnPath(['/a', '/b'], '/account')).toBe('/account');
  });
});
