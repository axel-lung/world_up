import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from './security-headers';

const site = { nonce: 'abc', development: false, https: true, commonsPhotos: false };
const directive = (policy: string, name: string) => policy.split('; ').find((part) => part.split(' ')[0] === name);

describe('contentSecurityPolicy', () => {
  it('runs only the scripts that carry the nonce in production', () => {
    expect(directive(contentSecurityPolicy(site), 'script-src')).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
  });

  it('loads nothing from another site, except the photos of the design page', () => {
    expect(contentSecurityPolicy(site)).not.toContain('://');
    expect(directive(contentSecurityPolicy({ ...site, commonsPhotos: true }), 'img-src')).toContain('https://commons.wikimedia.org');
  });

  it('upgrades to HTTPS only where the site has it', () => {
    expect(contentSecurityPolicy(site)).toContain('upgrade-insecure-requests');
    expect(contentSecurityPolicy({ ...site, https: false })).not.toContain('upgrade-insecure-requests');
  });
});
