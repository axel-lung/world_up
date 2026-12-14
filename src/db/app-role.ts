import type { PoolClient } from 'pg';

// The database account of the web app and the worker (decided on 2026-12-14).
// The database's owner, which the migrations use, may do anything, the server's
// files and commands included. This account reads and writes rows, and can't
// touch the tables' structure, the other accounts, or what the back-office's
// log already says.

/** The account's name and password, as APP_DATABASE_URL gives them. */
export function appRoleFrom(url: string): { name: string; password: string } {
  const { username, password } = new URL(url);
  const role = { name: decodeURIComponent(username), password: decodeURIComponent(password) };
  if (!role.name || !role.password) throw new Error('APP_DATABASE_URL needs a user name and a password');
  return role;
}

/**
 * Creates the account, or gives it this password, with its rights on the tables
 * there are now: run after each migration, as the database's owner.
 */
export async function grantAppRole(client: PoolClient, { name, password }: { name: string; password: string }): Promise<void> {
  await client.query('BEGIN');
  try {
    const { rows } = await client.query<{ owner: boolean }>('SELECT current_user = $1 AS owner', [name]);
    if (rows[0].owner) throw new Error("APP_DATABASE_URL must not name the database's owner");
    // A role's name and password can't be bound: format() quotes them
    await client.query(`SELECT set_config('app.role', $1, true), set_config('app.password', $2, true)`, [name, password]);
    await client.query(`
      DO $$
      DECLARE
        app text := current_setting('app.role');
        target text;
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = app) THEN
          EXECUTE format('CREATE ROLE %I', app);
        END IF;
        EXECUTE format(
          'ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
          app, current_setting('app.password'));
        FOREACH target IN ARRAY ARRAY['public', 'pgboss'] LOOP
          EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', target, app);
          EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I', target, app);
          EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO %I', target, app);
          EXECUTE format('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA %I TO %I', target, app);
        END LOOP;
        -- The log is added to, never rewritten
        EXECUTE format('REVOKE UPDATE, DELETE ON public.audit_log FROM %I', app);
      END
      $$`);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
