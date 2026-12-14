import { expect, test } from './helpers';

test('every response carries the security headers, and each page a nonce of its own', async ({ request }) => {
  const nonces = new Set<string>();
  for (const path of ['/login', '/rules', '/no-such-page', '/api/health', '/sw.js']) {
    const headers = (await request.get(path)).headers();
    expect(headers['strict-transport-security'], path).toContain('max-age=');
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['x-frame-options'], path).toBe('DENY');
    expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy'], path).toContain('geolocation=(self)');
    const nonce = /'nonce-([^']+)'/.exec(headers['content-security-policy'] ?? '')?.[1];
    if (nonce) nonces.add(nonce);
  }
  expect(nonces.size).toBe(3);
});

// The other pages are checked by every test (policyViolations in helpers.ts)
test('a script without the nonce does not run', async ({ page, policyViolations }) => {
  await page.goto('/login');
  const ran = await page.evaluate(() => {
    // As markup an attacker got into the page would: an inline handler
    document.body.insertAdjacentHTML('beforeend', '<button id="injected" onclick="window.injectedRan = true"></button>');
    document.getElementById('injected')!.click();
    return 'injectedRan' in window;
  });
  expect(ran).toBe(false);
  await expect.poll(() => policyViolations.length).toBeGreaterThan(0);
  policyViolations.length = 0;
});

test('the design page shows its Commons photos, and the error page its styles', async ({ page }) => {
  await page.goto('/design');
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
