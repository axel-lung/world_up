import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db } from '@/db';
import { searchCards } from '@/lib/catalog/admin';
import { getVisibleCard } from '@/lib/catalog/cards';
import { getSeries } from '@/lib/game/collection';
import { getActiveCollection } from '@/lib/game/rules';
import { searchPlayers } from '@/lib/players/admin';
import { findPlayer } from '@/lib/social/friends';

// The functions that take free text from a request: whatever it holds, it is
// compared as text and never read as SQL. Run as SQL, these would match every
// row, fail on a syntax error, or wait on pg_sleep.
const PAYLOADS = [
  `'`,
  `' OR '1'='1`,
  `' OR 1=1 --`,
  `') OR ('1'='1`,
  `"; DROP TABLE users; --`,
  `'; DROP TABLE users; --`,
  `' UNION SELECT id::text, email FROM users --`,
  `'||(SELECT pg_sleep(5))||'`,
  `\\' OR 1=1 --`,
  `$1`,
];

describe.each(PAYLOADS)('the text %s', (text) => {
  it('matches nothing', async () => {
    expect(await getActiveCollection(text)).toBeNull();
    expect(await getVisibleCard('heritage', text)).toBeNull();
    expect(await getVisibleCard(text, 'chateau-de-chambord')).toBeNull();
    expect(await getSeries(1, text)).toBeNull();
    expect(await findPlayer(db, text, { banned: true })).toBeNull();
    expect((await searchPlayers({ query: text, filter: 'all', page: 1 })).total).toBe(0);
  });

  it('comes back from the database unchanged', async () => {
    const result = await db.execute<{ value: string }>(sql`SELECT ${text}::text AS value`);
    expect(result.rows).toEqual([{ value: text }]);
  });
});

// A card's name may hold an apostrophe, hence the payloads with more than that
it.each(PAYLOADS.slice(1))('the back-office finds no card for %s', async (query) => {
  expect((await searchCards({ query, status: 'all', rarity: null, page: 1 })).total).toBe(0);
});

it.each(['%', '%%', '%_%'])('the wildcards %j are searched as characters', async (query) => {
  expect((await searchPlayers({ query, filter: 'all', page: 1 })).total).toBe(0);
});
