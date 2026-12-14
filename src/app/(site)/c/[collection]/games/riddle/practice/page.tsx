import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db';
import { GameHead } from '@/components/games/GameFrame';
import { PracticeRiddle } from '@/components/games/Riddle';
import { gamePath } from '@/lib/game/paths';
import { newPracticeRiddle } from '@/lib/game/riddles';
import { getActiveCollection, getGameRules } from '@/lib/game/rules';
import { allowHeavy } from '@/lib/heavy-requests';
import { requireSession } from '@/lib/session';
import phone from '../../../../../phone.module.css';
import styles from '../../../game.module.css';
import own from '../../games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games');
  return { title: `${t('riddle.title')} · ${t('practice.title')}` };
}

/** Practice riddles: any monument with a photo, as many as wished, against the same clock, for nothing. */
export default async function RiddlePracticePage({ params }: PageProps<'/c/[collection]/games/riddle/practice'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.riddlePractice);
  const allowed = allowHeavy('practiceRound', user.id);
  const [t, tGame, first, rules] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Game'),
    allowed ? newPracticeRiddle(collection.id, new Date()) : null,
    getGameRules(db, collection.id),
  ]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`} data-tight>
      {first ? (
        <PracticeRiddle
          collection={collection.slug}
          first={first}
          seconds={rules.minigameRoundSeconds}
          photoBase={paths.riddlePhoto}
          cardBase={`${paths.home}/cards`}
          backHref={paths.riddle}
        />
      ) : (
        <>
          <GameHead title={t('practice.riddleTitle')} backHref={paths.riddle} />
          <p className={phone.muted}>{allowed ? t('none') : tGame('errors.practiceTooFast')}</p>
        </>
      )}
    </main>
  );
}
