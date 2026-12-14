import { devices } from '@playwright/test';
import { inArray } from 'drizzle-orm';
// The pool stays open: Playwright runs the next test files in the same worker
import { users } from '@/db/schema';
import { db } from '@/db';
import { testCard } from '@/lib/catalog/testing';
import { createTestCollection, deleteTestData, type TestCollection } from '@/lib/game/testing';
import { expect, newPlayer, type Player, signUpAndVerify, test } from './helpers';

// The daily mini-games on a phone (decided on 2026-12-08), against the clock
// (2026-12-09): the screen before a game, a step's clock in the bar of play,
// the answers, the result. Steps of 10 seconds, the shortest /admin/rules allows.
const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices['Pixel 7'];
test.use({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent });

let collection: TestCollection;
const players: Player[] = [];

test.beforeAll(async () => {
  collection = await createTestCollection([1, 2, 3, 4, 5].map((id) => testCard(id, { rarity: 'ultra' })), {
    odds: { legendary: 0, ultra: 1_000_000, super: 0, rare: 0, uncommon: 0, common: 0 },
    rules: { geoRoundsPerDay: 1, minigameRoundSeconds: 10 },
  });
});

test.afterAll(async () => {
  const ids = players.length
    ? (await db.select({ id: users.id }).from(users).where(inArray(users.email, players.map((p) => p.email)))).map((u) => u.id)
    : [];
  await deleteTestData([collection.id], ids);
});

async function signedInPlayer(page: import('@playwright/test').Page) {
  const player = newPlayer();
  players.push(player);
  await signUpAndVerify(page, player);
}

test('the riddle starts from its screen, runs against the clock and ends on the monument', async ({ page }) => {
  test.slow();
  await signedInPlayer(page);
  await page.goto(`/c/${collection.slug}/games/riddle`);
  await expect(page.getByText('10 secondes par détail', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Commencer' }).click();

  // The bar of play: the clock, and no tab bar under the answers
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Collection' })).toBeHidden();
  const choices = page.getByRole('list').last().getByRole('button');
  await expect(choices).toHaveCount(4);
  // Answer until found: each wrong answer strikes its name out. The message
  // of the previous one may still show, so the names left tell the answer came.
  const open = choices.and(page.locator(':not([disabled])'));
  const found = page.getByText(/^Trouvé en/);
  for (let i = 0; i < 4; i++) {
    await open.first().click();
    await expect.poll(async () => (await found.isVisible()) || (await open.count()) === 3 - i).toBe(true);
    if (await found.isVisible()) break;
  }
  await expect(page.getByText(/^Trouvé en \d essais? !$/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Voir la carte' })).toBeVisible();
});

test('a photo of the map game is placed and scored, and the practice’s clock runs out', async ({ page }) => {
  test.slow();
  await signedInPlayer(page);
  await page.goto(`/c/${collection.slug}/games/geo`);
  await page.getByRole('button', { name: 'Commencer' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  const send = page.getByRole('button', { name: 'Valider ma position' });
  await expect(send).toBeDisabled();
  const map = page.getByRole('application');
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await send.click();
  await expect(page.getByRole('status').filter({ hasText: '/ 5 000 points' })).toBeVisible();
  await page.getByRole('button', { name: 'Voir mon score' }).click();
  await expect(page.getByText('Partie terminée. De nouvelles photos vous attendent demain.')).toBeVisible();

  // Practice: nothing placed, the clock runs out and shows the monument
  await page.goto(`/c/${collection.slug}/games/geo/practice`);
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByText('Temps écoulé : aucun point placé.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Photo suivante' })).toBeVisible();
});
