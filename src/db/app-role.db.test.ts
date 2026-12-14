import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool as owner } from '@/db';
import { appRoleFrom, grantAppRole } from './app-role';

// A throwaway account on the test database, with a name and a password that
// would break out of a statement put together carelessly
const name = `app-"test"-${randomBytes(4).toString('hex')}`;
const url = new URL(process.env.DATABASE_URL!);
url.username = encodeURIComponent(name);
url.password = encodeURIComponent(`it's "quoted"; $$ %L`);

let app: Pool;

async function grant() {
  const client = await owner.connect();
  try {
    await grantAppRole(client, appRoleFrom(url.href));
  } finally {
    client.release();
  }
}

const refused = (statement: string) => app.query(statement).then(
  () => 'allowed',
  (error: { code?: string }) => error.code,
);
const NOT_ALLOWED = '42501';

beforeAll(async () => {
  await grant();
  app = new Pool({ connectionString: url.href, max: 1 });
});

afterAll(async () => {
  await app.end();
  const quoted = `"${name.replaceAll('"', '""')}"`;
  for (const statement of ['DROP OWNED BY ', 'DROP ROLE ']) await owner.query({ text: statement.concat(quoted) });
});

describe('the account of the web app and the worker', () => {
  it('signs in, and reads and writes the rows of the game and of the job queues', async () => {
    for (const table of ['users', 'cards', 'audit_log', 'pgboss.job']) {
      expect((await app.query({ text: 'SELECT count(*) FROM '.concat(table) })).rows).toHaveLength(1);
    }
    for (const statement of ['UPDATE users SET name = name WHERE false', 'DELETE FROM sessions WHERE false', 'DELETE FROM pgboss.job WHERE false']) {
      expect(await refused(statement)).toBe('allowed');
    }
  });

  it("can't change the structure, rewrite the log, or reach the server and the other accounts", async () => {
    for (const statement of [
      'DROP TABLE users',
      'TRUNCATE users',
      'ALTER TABLE users ADD COLUMN extra text',
      'CREATE TABLE extra (id int)',
      'UPDATE audit_log SET action = action WHERE false',
      'DELETE FROM audit_log WHERE false',
      "COPY (SELECT 1) TO PROGRAM 'true'",
      "SELECT pg_read_file('/etc/passwd')",
      'SELECT * FROM pg_authid',
      'CREATE ROLE another SUPERUSER',
      'SELECT * FROM drizzle.__drizzle_migrations',
    ]) {
      expect(await refused(statement), statement).toBe(NOT_ALLOWED);
    }
  });

  it('is given again at each migration', async () => {
    await expect(grant()).resolves.toBeUndefined();
  });

  it("is never the database's owner", async () => {
    const client = await owner.connect();
    try {
      const role = appRoleFrom(process.env.DATABASE_URL!);
      await expect(grantAppRole(client, role)).rejects.toThrow('owner');
    } finally {
      client.release();
    }
    expect(() => appRoleFrom('postgres://worldup_app@db:5432/worldup')).toThrow('password');
  });
});
