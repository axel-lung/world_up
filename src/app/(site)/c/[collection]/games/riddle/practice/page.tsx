import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PracticeRiddle } from '@/components/games/Riddle';
import { gamePath } from '@/lib/game/paths';
import { newPracticeRiddle } from '@/lib/game/riddles';
import { getActiveCollection } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../../../phone.module.css';
import styles from '../../../game.module.css';
import own from '../../games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games');
  return { title: `${t('riddle.title')} · ${t('practice.title')}` };
}

/** Practice riddles: any monument with a photo, as many as wished, for nothing. */
export default async function RiddlePracticePage({ params }: PageProps<'/c/[collection]/games/riddle/practice'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  await requireSession(paths.riddlePractice);
  const [t, first] = await Promise.all([getTranslations('Games'), newPracticeRiddle(collection.id, new Date())]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`}>
      <header className={phone.head}>
        <Link href={paths.games} className={phone.iconAction} aria-label={t('back')}>
          <ArrowLeft aria-hidden />
        </Link>
        <h1>{t('practice.riddleTitle')}</h1>
      </header>
      <p className={phone.muted}>{t('practice.intro')}</p>
      {first ? (
        <PracticeRiddle collection={collection.slug} first={first} photoBase={paths.riddlePhoto} cardBase={`${paths.home}/cards`} />
      ) : (
        <p className={phone.muted}>{t('none')}</p>
      )}
    </main>
  );
}
