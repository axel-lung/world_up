import { countEmails, expect, linkFromEmail, logIn, newPlayer, signUp, signUpAndVerify, test } from './helpers';

test('a player signs up, confirms the address, edits the profile, exports and deletes the account', async ({ page }) => {
  const player = newPlayer();
  await signUpAndVerify(page, player);

  // A new player starts on the game's home
  await page.getByRole('link', { name: 'Commencer à jouer' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Bonjour ${player.pseudo}`);
  await page.getByRole('link', { name: 'Mon compte' }).click();
  await expect(page.getByRole('heading', { name: 'Mon compte', exact: true })).toBeVisible();
  // The address is in the profile's facts (a phone's settings row shows it too, hidden here)
  await expect(page.getByRole('definition').filter({ hasText: player.email })).toBeVisible();
  await expect(page.getByText('31 mai 1990')).toBeVisible();

  const newPseudo = `${player.pseudo}x`.slice(-20);
  await page.getByLabel('Pseudo').fill(newPseudo);
  await page.getByRole('button', { name: 'Enregistrer le pseudo' }).click();
  await expect(page.getByText('Pseudo enregistré.')).toBeVisible();

  const response = await page.request.get('/account/export');
  expect(response.headers()['content-disposition']).toContain('attachment');
  const data = await response.json();
  expect(data.account).toMatchObject({ pseudo: newPseudo, email: player.email, birthDate: '1990-05-31', emailVerified: true });
  expect(data.consents).toEqual([expect.objectContaining({ document: 'terms', version: expect.any(String) })]);

  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('main').getByRole('link', { name: 'Se connecter' })).toBeVisible();
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login\?next=%2Faccount$/);

  // Signing in from there leads back to the account page
  await page.getByLabel('Adresse e-mail').fill(player.email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(player.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('heading', { name: 'Mon compte', exact: true })).toBeVisible();

  const deletion = page.getByRole('region', { name: 'Supprimer mon compte' });
  await deletion.getByLabel('Mot de passe').fill(player.password);
  await deletion.getByRole('button', { name: 'Supprimer définitivement mon compte' }).click();
  await expect(page.getByText('Votre compte et ses données ont été supprimés.')).toBeVisible();

  await logIn(page, player.email, player.password);
  await expect(page.getByText('Adresse e-mail ou mot de passe incorrect.')).toBeVisible();
});

test('signup is refused under 18', async ({ page }) => {
  const player = newPlayer();
  const today = new Date();
  const seventeen = `${today.getFullYear() - 17}-01-01`;
  await signUp(page, player, seventeen);

  await expect(page.getByText('Le jeu est réservé aux personnes de 18 ans et plus.')).toBeVisible();
  await expect(page.getByLabel('Date de naissance')).toBeFocused();
  // Nothing created, nothing sent.
  expect(await countEmails(page.request, player.email)).toBe(0);
});

test('a pseudo is taken whatever its case', async ({ page }) => {
  const first = newPlayer();
  await signUp(page, first);
  await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();

  await signUp(page, { ...newPlayer(), pseudo: first.pseudo.toUpperCase() });
  await expect(page.getByText('Ce pseudo est déjà pris.')).toBeVisible();
});

test('signing up again with a known address reveals nothing and warns its owner', async ({ page }) => {
  const player = newPlayer();
  await signUp(page, player);
  await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();

  await signUp(page, { ...newPlayer(), email: player.email });
  await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();
  await linkFromEmail(page.request, player.email, 'Votre adresse a servi à une inscription');
});

test('signing in before confirming sends a new link', async ({ page }) => {
  const player = newPlayer();
  await signUp(page, player);
  await expect(page.getByRole('heading', { name: 'Confirmez votre adresse e-mail' })).toBeVisible();
  await linkFromEmail(page.request, player.email, 'Confirmez votre adresse e-mail');

  await logIn(page, player.email, player.password);
  await expect(page.getByText("Votre adresse e-mail n'est pas encore confirmée.")).toBeVisible();
  // The new e-mail goes through the queue, like the first one
  await expect
    .poll(() => countEmails(page.request, player.email, 'Confirmez votre adresse e-mail'), { timeout: 15_000 })
    .toBe(2);

  // The new link signs the player in and leads to the page they were going to:
  // the game's home, from a plain /login
  await page.goto(await linkFromEmail(page.request, player.email, 'Confirmez votre adresse e-mail'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Bonjour ${player.pseudo}`);
});

test('a forgotten password is reset through the e-mailed link', async ({ page }) => {
  const player = newPlayer();
  await signUpAndVerify(page, player);
  await page.context().clearCookies();

  await page.goto('/login');
  await page.getByRole('link', { name: 'Mot de passe oublié ?' }).click();
  await expect(page.getByRole('heading', { name: 'Mot de passe oublié' })).toBeVisible();
  await page.getByLabel('Adresse e-mail').fill(player.email);
  await page.getByRole('button', { name: 'Recevoir le lien' }).click();
  await expect(page.getByText(`Si un compte existe pour ${player.email}`)).toBeVisible();

  const link = await linkFromEmail(page.request, player.email, 'Choisissez un nouveau mot de passe');
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  const newPassword = 'nouveau-mot-de-passe-2026';
  await page.getByLabel('Nouveau mot de passe').fill(newPassword);
  await page.getByRole('button', { name: 'Enregistrer le mot de passe' }).click();
  await expect(page.getByText('Votre mot de passe est modifié')).toBeVisible();
  // Its owner is told, whoever asked for the link
  await expect.poll(() => countEmails(page.request, player.email, 'Votre mot de passe World Up a changé'), { timeout: 15_000 }).toBe(1);

  // The link works once.
  await page.goto(link);
  await expect(page.getByText("Ce lien n'est plus valable")).toBeVisible();

  await logIn(page, player.email, newPassword);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Bonjour ${player.pseudo}`);
});

test('the login page never leads away from the site', async ({ page, baseURL }) => {
  // Browsers drop a tab and read a backslash as a slash: these are //example.org
  const addresses = ['//example.org', '/%09/example.org', '/%5Cexample.org', 'https://example.org'];
  const elsewhere: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).hostname === 'example.org') elsewhere.push(request.url());
  });
  const player = newPlayer();
  await signUpAndVerify(page, player);

  // Signed in already: redirected at once
  for (const next of addresses) {
    await page.goto(`/login?next=${next}`);
    expect(new URL(page.url()).origin, next).toBe(new URL(baseURL!).origin);
  }

  // Or once the form is sent
  await page.context().clearCookies();
  await page.goto(`/login?next=${addresses[1]}`);
  await page.getByLabel('Adresse e-mail').fill(player.email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(player.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Bonjour ${player.pseudo}`);
  expect(elsewhere).toEqual([]);
});

test('login attempts are rate limited', async ({ page }) => {
  // Better Auth only limits in production: CI runs the tests against `next start`.
  test.skip(!process.env.CI, 'rate limits are off in development');
  const player = newPlayer();
  for (let attempt = 1; attempt <= 10; attempt++) {
    await logIn(page, player.email, 'wrong-password-123');
    await expect(page.getByText('Adresse e-mail ou mot de passe incorrect.')).toBeVisible();
  }
  await logIn(page, player.email, 'wrong-password-123');
  await expect(page.getByText('Trop de tentatives. Réessayez un peu plus tard, dans une heure au maximum.')).toBeVisible();
});
