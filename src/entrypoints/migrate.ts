import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';
import { appRoleFrom, grantAppRole } from '@/db/app-role';
import { requireEnv } from '@/lib/env';
import { createQueues } from '@/lib/queues';

// Run by the worldup-migrate container (`node migrate.js`) and by
// `npm run db:migrate`. Web and worker only start once it exits with code 0.
async function main() {
  const connectionString = requireEnv('DATABASE_URL');
  const pool = new Pool({ connectionString, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), {
      migrationsFolder: path.join(process.cwd(), 'drizzle'),
    });
    console.log('Migrations applied');
  } finally {
    await pool.end();
  }

  // The pg-boss schema and the queues, which the web app sends jobs to.
  const boss = new PgBoss({ connectionString, max: 1, supervise: false, schedule: false, registerInstance: false });
  await boss.start();
  try {
    await createQueues(boss);
    console.log('Job queues ready');
  } finally {
    await boss.stop({ graceful: false });
  }

  // The web app's and the worker's own account, once the server has one
  if (process.env.APP_DATABASE_URL) {
    const role = appRoleFrom(process.env.APP_DATABASE_URL);
    const grants = new Pool({ connectionString, max: 1 });
    try {
      const client = await grants.connect();
      try {
        await grantAppRole(client, role);
      } finally {
        client.release();
      }
      console.log('Rights of the app account granted');
    } finally {
      await grants.end();
    }
  }
}

main().catch((error) => {
  console.error('Migration failed:', error);
  process.exit(1);
});
