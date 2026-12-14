import type { PgBoss, Queue } from 'pg-boss';

type QueueOptions = Omit<Queue, 'name'>;

// Every pg-boss queue. migrate.js creates them, so the web app can send jobs
// before the worker has ever run; src/worker/jobs.ts registers their handlers.
export const queues = {
  // Transactional e-mails. The payload holds an address and a one-time link:
  // keep finished jobs one day only.
  email: {
    name: 'send-email',
    options: { retryLimit: 5, retryDelay: 30, retryBackoff: true, expireInSeconds: 60, deleteAfterSeconds: 86_400 },
  },
  // Deletes the accounts the privacy policy no longer keeps (src/lib/account-retention.ts).
  accountRetention: {
    name: 'account-retention',
    options: { retryLimit: 3, retryDelay: 600, expireInSeconds: 300, deleteAfterSeconds: 7 * 86_400 },
  },
  // Settles the auctions over and marks the expired trade offers, telling their
  // players (src/lib/game/auctions.ts, trades.ts).
  // Every minute; a run missed is caught up by the next, so no retries.
  marketSettle: {
    name: 'market-settle',
    options: { retryLimit: 0, expireInSeconds: 50, deleteAfterSeconds: 3_600 },
  },
  // Tells the players whose free pack reserve is full again (notifyFullReserves
  // in src/lib/game/packs.ts). Every minute; a run missed is caught up by the next.
  packsFull: {
    name: 'packs-full',
    options: { retryLimit: 0, expireInSeconds: 50, deleteAfterSeconds: 3_600 },
  },
  // Tells the players whose daily streak would break tomorrow (remindStreaks
  // in src/lib/game/streaks.ts). At 20:00 in Paris; a run that fails is tried
  // again within the evening.
  streakReminder: {
    name: 'streak-reminder',
    options: { retryLimit: 3, retryDelay: 300, expireInSeconds: 600, deleteAfterSeconds: 7 * 86_400 },
  },
  // Tells the administrator when the last backup is too old
  // (src/worker/check-backup.ts). Every morning.
  backupCheck: {
    name: 'backup-check',
    options: { retryLimit: 3, retryDelay: 600, expireInSeconds: 60, deleteAfterSeconds: 7 * 86_400 },
  },
  // A notification for one device (src/worker/send-push.ts), sent by notify()
  // in the event's transaction. A push still unsent after an hour is dropped:
  // the notification stays on /activity.
  push: {
    name: 'send-push',
    options: {
      retryLimit: 4,
      retryDelay: 30,
      retryBackoff: true,
      expireInSeconds: 30,
      retentionSeconds: 3_600,
      deleteAfterSeconds: 3_600,
    },
  },
} satisfies Record<string, { name: string; options: QueueOptions }>;

// Recurring jobs, stored by migrate.js with the queues; the worker sends them.
// A day missed while the worker was down is caught up once.
const schedules = [
  { queue: queues.accountRetention.name, cron: '30 4 * * *' },
  { queue: queues.marketSettle.name, cron: '* * * * *' },
  { queue: queues.packsFull.name, cron: '* * * * *' },
  { queue: queues.streakReminder.name, cron: '0 20 * * *' },
  { queue: queues.backupCheck.name, cron: '0 9 * * *' },
];

export async function createQueues(boss: PgBoss): Promise<void> {
  for (const queue of Object.values(queues)) {
    await boss.createQueue(queue.name, queue.options);
  }
  for (const { queue, cron } of schedules) {
    await boss.schedule(queue, cron, null, { tz: 'Europe/Paris', missed: 'once' });
  }
}
