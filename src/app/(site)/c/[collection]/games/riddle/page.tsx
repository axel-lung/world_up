import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { DailyRiddle } from '@/components/games/Riddle';
import { ButtonLink } from '@/components/ui/Button';
import { gamePath } from '@/lib/game/paths';
import { getRiddleView } from '@/lib/game/riddles';
import { getActiveCollection } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../../phone.module.css';
import styles from '../../game.module.css';
import own from '../games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games.riddle');
  return { title: t('title') };
}

/** Today's riddle (decided on 2026-12-08): the same for every player, paid by the try it is solved at. */
export default async function RiddlePage({ params }: PageProps<'/c/[collection]/games/riddle'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.riddle);
  const [t, view] = await Promise.all([getTranslations('Games'), getRiddleView(user.id, collection.id, new Date())]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`}>
      <header className={phone.head}>
        <Link href={paths.games} className={phone.iconAction} aria-label={t('back')}>
          <ArrowLeft aria-hidden />
        </Link>
        <h1>{t('riddle.title')}</h1>
      </header>
      <p className={phone.muted}>{t('riddle.how')}</p>
      {view ? (
        <DailyRiddle
          collection={collection.slug}
          day={view.day}
          choices={view.choices}
          guesses={view.guesses}
          solved={view.solved}
          step={view.step}
          coins={view.coins}
          nextCoins={view.nextCoins}
          answer={view.answer}
          photoBase={paths.riddlePhoto}
          cardBase={`${paths.home}/cards`}
        />
      ) : (
        <p className={phone.muted}>{t('none')}</p>
      )}
      <ButtonLink href={paths.riddlePractice} className={own.practiceLink}>
        {t('practice.title')}
      </ButtonLink>
    </main>
  );
}
