import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueueEmail } from './job-queue';
import { reportServerError } from './server-errors';

vi.mock('./job-queue', () => ({ enqueueEmail: vi.fn() }));

const MINUTE = 60_000;
const sent = () => vi.mocked(enqueueEmail).mock.calls.map(([job]) => ({ count: job.count, lines: job.lines }));

describe('reportServerError', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-14T10:00:00Z') });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ADMIN_EMAIL', 'admin@example.test');
    vi.mocked(enqueueEmail).mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('groups the errors of a minute, then sends one e-mail an hour at most, and keeps what could not be sent', async () => {
    reportServerError('/c/[collection]');
    reportServerError('/c/[collection]');
    reportServerError('worker/market-settle');
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(sent()).toEqual([{ count: 3, lines: ['2 × /c/[collection]', '1 × worker/market-settle'] }]);

    // The next ones wait for the hour to pass
    reportServerError('/friends');
    await vi.advanceTimersByTimeAsync(59 * MINUTE);
    expect(sent()).toHaveLength(1);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(enqueueEmail).mockRejectedValueOnce(new Error('database down'));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(sent()).toHaveLength(2);

    // That one failed: tried again five minutes later
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(sent().at(-1)).toEqual({ count: 1, lines: ['1 × /friends'] });
    await vi.advanceTimersByTimeAsync(120 * MINUTE);
    expect(sent()).toHaveLength(3);
  });

  it('stays quiet outside production and without an administrator', async () => {
    vi.stubEnv('ADMIN_EMAIL', '');
    reportServerError('/friends');
    vi.stubEnv('ADMIN_EMAIL', 'admin@example.test');
    vi.stubEnv('NODE_ENV', 'development');
    reportServerError('/friends');
    await vi.advanceTimersByTimeAsync(120 * MINUTE);
    expect(enqueueEmail).not.toHaveBeenCalled();
  });
});
