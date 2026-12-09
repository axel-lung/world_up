import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db';
import { GameHead } from '@/components/games/GameFrame';
import { PracticeGeoGame } from '@/components/games/GeoGame';
import { newPracticeGeo } from '@/lib/game/geo-games';
import { gamePath } from '@/lib/game/paths';
import { getActiveCollection, getGameRules } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../../../phone.module.css';
import styles from '../../../game.module.css';
import own from '../../games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games');
  return { title: `${t('geo.title')} · ${t('practice.title')}` };
}

/** Practice photos for the map game: any monument, as many as wished, against the same clock, for nothing. */
export default async function GeoPracticePage({ params }: PageProps<'/c/[collection]/games/geo/practice'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  await requireSession(paths.geoPractice);
  const [t, first, rules] = await Promise.all([
    getTranslations('Games'),
    newPracticeGeo(collection.id, new Date()),
    getGameRules(db, collection.id),
  ]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page} ${own.wide}`} data-tight>
      {first ? (
        <PracticeGeoGame
          collection={collection.slug}
          first={first}
          seconds={rules.minigameRoundSeconds}
          photoBase={paths.geoPhoto}
          cardBase={`${paths.home}/cards`}
          backHref={paths.geo}
        />
      ) : (
        <>
          <GameHead title={t('practice.geoTitle')} backHref={paths.geo} />
          <p className={phone.muted}>{t('none')}</p>
        </>
      )}
    </main>
  );
}
