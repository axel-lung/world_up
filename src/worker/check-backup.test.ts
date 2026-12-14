import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupIsLate } from './check-backup';

describe('backupIsLate', () => {
  const now = new Date('2026-12-14T09:00:00Z');
  let dir: string;
  beforeEach(async () => void (dir = await mkdtemp(path.join(tmpdir(), 'backup-status-'))));
  afterEach(() => rm(dir, { recursive: true }));

  const lastSuccess = (text: string) => writeFile(path.join(dir, 'last-success'), text);
  const seconds = (iso: string) => `${Date.parse(iso) / 1000}\n`;

  it('tells a backup of the last day from an older one', async () => {
    await lastSuccess(seconds('2026-12-13T07:00:01Z'));
    expect(await backupIsLate(now, dir)).toBe(false);
    await lastSuccess(seconds('2026-12-13T06:59:00Z'));
    expect(await backupIsLate(now, dir)).toBe(true);
  });

  it('counts no date, or an unreadable one, as late', async () => {
    expect(await backupIsLate(now, dir)).toBe(true);
    await lastSuccess('');
    expect(await backupIsLate(now, dir)).toBe(true);
    await lastSuccess('yesterday');
    expect(await backupIsLate(now, dir)).toBe(true);
  });

  it('says nothing where nothing backs up', async () => {
    expect(await backupIsLate(now, path.join(dir, 'absent'))).toBe(false);
  });
});
