import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { DailyGeoGame } from '@/components/games/GeoGame';
import { ButtonLink } from '@/components/ui/Button';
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

/** Today's map game (decided on 2026-12-08): the same photos for every player, placed on the map of France. */
export default async function GeoPage({ params }: PageProps<'/c/[collection]/games/geo'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.geo);
  const [t, view] = await Promise.all([getTranslations('Games'), getGeoDayView(user.id, collection.id, new Date())]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`}>
      <header className={phone.head}>
        <Link href={paths.games} className={phone.iconAction} aria-label={t('back')}>
          <ArrowLeft aria-hidden />
        </Link>
        <h1>{t('geo.title')}</h1>
      </header>
      <p className={phone.muted}>{t('geo.how', { points: view?.pointsPerCoin ?? 1000 })}</p>
      {view ? (
        <DailyGeoGame
          collection={collection.slug}
          day={view.day}
          rounds={view.rounds}
          results={view.results}
          next={view.next}
          total={view.total}
          coins={view.coins}
          photoBase={paths.geoPhoto}
          cardBase={`${paths.home}/cards`}
        />
      ) : (
        <p className={phone.muted}>{t('none')}</p>
      )}
      <ButtonLink href={paths.geoPractice} className={own.practiceLink}>
        {t('practice.title')}
      </ButtonLink>
    </main>
  );
}
