import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { GameHead } from '@/components/games/GameFrame';
import { DailyGeoGame } from '@/components/games/GeoGame';
import { getGeoDayView } from '@/lib/game/geo-games';
import { gamePath } from '@/lib/game/paths';
import { getActiveCollection } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../../phone.module.css';
import styles from '../../game.module.css';
import own from '../games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games.geo');
  return { title: t('title') };
}

/**
 * Today's map game (decided on 2026-12-08): the same photos for every player,
 * each placed on the map of France against the clock (2026-12-09).
 */
export default async function GeoPage({ params }: PageProps<'/c/[collection]/games/geo'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.geo);
  const [t, view] = await Promise.all([getTranslations('Games'), getGeoDayView(user.id, collection.id, new Date())]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page} ${own.wide}`} data-tight>
      {view ? (
        <DailyGeoGame
          collection={collection.slug}
          view={view}
          photoBase={paths.geoPhoto}
          cardBase={`${paths.home}/cards`}
          backHref={paths.games}
          practiceHref={paths.geoPractice}
        />
      ) : (
        <>
          <GameHead title={t('geo.title')} backHref={paths.games} />
          <p className={phone.muted}>{t('none')}</p>
        </>
      )}
    </main>
  );
}
