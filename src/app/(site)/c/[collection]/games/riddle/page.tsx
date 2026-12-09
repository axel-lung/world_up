import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db';
import { GameHead } from '@/components/games/GameFrame';
import { DailyRiddle } from '@/components/games/Riddle';
import { gamePath } from '@/lib/game/paths';
import { getRiddleView } from '@/lib/game/riddles';
import { getActiveCollection, getGameRules } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../../phone.module.css';
import styles from '../../game.module.css';
import own from '../games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games.riddle');
  return { title: t('title') };
}

/**
 * Today's riddle (decided on 2026-12-08): the same for every player, each
 * step against the clock (2026-12-09), paid by the try it is solved at.
 */
export default async function RiddlePage({ params }: PageProps<'/c/[collection]/games/riddle'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.riddle);
  const [t, view, rules] = await Promise.all([
    getTranslations('Games'),
    getRiddleView(user.id, collection.id, new Date()),
    getGameRules(db, collection.id),
  ]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`} data-tight>
      {view ? (
        <DailyRiddle
          collection={collection.slug}
          view={view}
          photoBase={paths.riddlePhoto}
          cardBase={`${paths.home}/cards`}
          backHref={paths.games}
          practiceHref={paths.riddlePractice}
          coinsByTry={[rules.riddleCoinsFirst, rules.riddleCoinsSecond, rules.riddleCoinsThird]}
        />
      ) : (
        <>
          <GameHead title={t('riddle.title')} backHref={paths.games} />
          <p className={phone.muted}>{t('none')}</p>
        </>
      )}
    </main>
  );
}
