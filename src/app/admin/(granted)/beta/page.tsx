import type { Metadata } from 'next';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Button } from '@/components/ui/Button';
import { requireAdmin } from '@/lib/admin';
import { listBetaSignups } from '@/lib/beta-signups';
import { deleteSignupAction, markInvitedAction } from './actions';
import styles from '../../admin.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Admin.beta');
  return { title: t('title') };
}

type Signup = Awaited<ReturnType<typeof listBetaSignups>>[number];

// The closed beta's testers (/beta). The Play Console takes a list of
// addresses separated by commas: the new ones are shown ready to copy.
export default async function AdminBetaPage() {
  await requireAdmin();
  const [t, format, pending, invited] = await Promise.all([
    getTranslations('Admin.beta'),
    getFormatter(),
    listBetaSignups({ invited: false }),
    listBetaSignups({ invited: true }),
  ]);
  const date = (value: Date) => format.dateTime(value, { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });

  const table = (rows: Signup[], invitedList: boolean) => (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t('email')}</th>
            <th scope="col">{t('signedUp')}</th>
            {invitedList && <th scope="col">{t('invitedAt')}</th>}
            <th scope="col">{t('actions')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.email}</td>
              <td>{date(row.createdAt)}</td>
              {invitedList && <td>{row.invitedAt && date(row.invitedAt)}</td>}
              <td>
                <form action={deleteSignupAction}>
                  <input type="hidden" name="id" value={row.id} />
                  <Button type="submit" variant="ghost">
                    {t('delete')}
                  </Button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <main className={styles.stack}>
      <header className={styles.header}>
        <h1>{t('title')}</h1>
      </header>
      <p className={styles.muted}>{t('intro')}</p>
      <section className={styles.section} aria-labelledby="pending-heading">
        <h2 id="pending-heading">{t('pending', { count: pending.length })}</h2>
        {pending.length > 0 ? (
          <>
            <div className="field">
              <label htmlFor="beta-copy">{t('copy')}</label>
              <textarea
                id="beta-copy"
                className="input"
                readOnly
                rows={Math.min(8, Math.ceil(pending.length / 3) + 1)}
                value={pending.map((row) => row.email).join(', ')}
              />
            </div>
            <form action={markInvitedAction}>
              {pending.map((row) => (
                <input key={row.id} type="hidden" name="id" value={row.id} />
              ))}
              <Button type="submit" variant="primary">
                {t('markInvited')}
              </Button>
            </form>
            {table(pending, false)}
          </>
        ) : (
          <p className={styles.muted}>{t('emptyPending')}</p>
        )}
      </section>
      <section className={styles.section} aria-labelledby="invited-heading">
        <h2 id="invited-heading">{t('invited', { count: invited.length })}</h2>
        {invited.length > 0 ? table(invited, true) : <p className={styles.muted}>{t('emptyInvited')}</p>}
      </section>
    </main>
  );
}
