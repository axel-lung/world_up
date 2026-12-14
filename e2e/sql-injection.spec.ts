import { expect, test } from './helpers';

const PAYLOADS = [`' OR '1'='1`, `'; DROP TABLE users; --`, `' UNION SELECT email FROM users --`, `'||(SELECT pg_sleep(60))||'`];

// A quote read as SQL would fail (500), match a row (200) or wait on pg_sleep
test('SQL in an address finds nothing', async ({ request }) => {
  for (const payload of PAYLOADS) {
    const text = encodeURIComponent(payload);
    const paths = [
      `/c/${text}/map/monuments`,
      `/c/${text}/map/monuments/1`,
      `/c/heritage/map/monuments/${text}`,
      `/c/${text}/games/geo/photo?day=${text}&position=${text}`,
      `/c/${text}/games/riddle/photo?day=${text}&step=${text}`,
      `/uploads/${text}`,
      `/map/tiles/${text}/1/1/1.pbf`,
    ];
    const statuses = await Promise.all(paths.map(async (path) => (await request.get(path)).status()));
    expect(statuses, payload).toEqual(paths.map(() => 404));
  }
});

test('SQL sent to the account endpoints is refused', async ({ request }) => {
  // In production, one IP address may sign up 5 times an hour: each payload has its own
  let headers = {};
  const post = (path: string, data: object) => request.post(`/api/auth${path}`, { data, headers });
  const signup = {
    name: 'injection-test',
    email: 'nobody@example.com',
    password: 'a long enough password',
    birthDate: '1990-01-01',
    acceptTerms: true,
  };
  for (const payload of PAYLOADS) {
    const byte = () => Math.floor(Math.random() * 254) + 1;
    headers = { 'x-forwarded-for': `10.${byte()}.${byte()}.${byte()}` };
    const email = `${payload}@example.com`;
    for (const value of [email, [email], { value: email }]) {
      const signIn = await post('/sign-in/email', { email: value, password: payload });
      expect([400, 401, 422], `sign-in ${JSON.stringify(value)}`).toContain(signIn.status());
      const signUp = await post('/sign-up/email', { ...signup, email: value });
      expect(signUp.status(), `sign-up ${JSON.stringify(value)}`).toBe(400);
    }
    expect((await post('/sign-up/email', { ...signup, name: payload })).status()).toBe(400);
    // A well-formed address without an account
    const unknown = await post('/sign-in/email', { email: 'nobody@example.com', password: payload });
    expect(unknown.status()).toBe(401);
    const verify = await request.get(`/api/auth/verify-email?token=${encodeURIComponent(payload)}`, { maxRedirects: 0 });
    expect(verify.status()).toBeLessThan(500);
    // Nothing above opened a session
    expect(await (await request.get('/api/auth/get-session')).json()).toBeNull();
  }
});
