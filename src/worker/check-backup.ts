import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { alertAdmin } from '@/lib/admin-alerts';
import { queues } from '@/lib/queues';
import type { JobDefinition } from './jobs';

// The worldup-backup container dates its last success in a volume the worker
// reads (backup/backup.sh). A backup that stops says nothing by itself: one is
// missed only the day it is needed.

const STATUS_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), 'backup-status');
// A day, and the time a dump and its copy take
const MAX_AGE_MS = 26 * 60 * 60 * 1000;

/**
 * Whether the last backup is too old, or was never made. False where nothing
 * backs up (no status folder), as on a development machine.
 */
export async function backupIsLate(now: Date, dir = STATUS_DIR): Promise<boolean> {
  const there = await stat(dir).then((found) => found.isDirectory(), () => false);
  if (!there) return false;
  const seconds = Number(await readFile(path.join(dir, 'last-success'), 'utf8').catch(() => ''));
  // An empty file reads as 0: too old as well. `!(…)` covers what isn't a number.
  return !(now.getTime() - seconds * 1000 < MAX_AGE_MS);
}

export function createBackupCheckJob(): JobDefinition {
  return {
    name: queues.backupCheck.name,
    handler: async () => {
      if (!(await backupIsLate(new Date()))) return;
      console.error('The last backup is more than 26 hours old');
      await alertAdmin('backupMissing');
    },
  };
}
