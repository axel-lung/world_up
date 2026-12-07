import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { BetaForm } from './BetaForm';
import info from '../info.module.css';
import styles from './page.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Beta');
  return { title: t('title'), description: t('description'), alternates: { canonical: '/beta' } };
}

const STEPS = ['address', 'added', 'mail'] as const;

// Signing up for the Play Store's closed beta (src/lib/beta-signups.ts): the
// address goes to /admin/beta, from where it is added to the Play Console.
export default async function BetaPage() {
  const t = await getTranslations('Beta');
  return (
    <main className={`${info.page} ${styles.page}`}>
      <header className={info.header}>
        <h1>{t('title')}</h1>
        <p>{t('intro')}</p>
      </header>
      <section className={info.section} aria-labelledby="beta-steps">
        <h2 id="beta-steps">{t('stepsTitle')}</h2>
        <ol className={styles.steps}>
          {STEPS.map((step) => (
            <li key={step}>{t(`steps.${step}`)}</li>
          ))}
        </ol>
      </section>
      <BetaForm />
    </main>
  );
}
