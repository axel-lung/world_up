import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PracticeGeoGame } from '@/components/games/GeoGame';
import { newPracticeGeo } from '@/lib/game/geo-games';
import { gamePath } from '@/lib/game/paths';
import { getActiveCollection } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../../../phone.module.css';
import styles from '../../../game.module.css';
import own from '../../games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games');
  return { title: `${t('geo.title')} · ${t('practice.title')}` };
}

/** Practice photos for the map game: any monument, as many as wished, for nothing. */
export default async function GeoPracticePage({ params }: PageProps<'/c/[collection]/games/geo/practice'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  await requireSession(paths.geoPractice);
  const [t, first] = await Promise.all([getTranslations('Games'), newPracticeGeo(collection.id, new Date())]);

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`}>
      <header className={phone.head}>
        <Link href={paths.games} className={phone.iconAction} aria-label={t('back')}>
          <ArrowLeft aria-hidden />
        </Link>
        <h1>{t('practice.geoTitle')}</h1>
      </header>
      <p className={phone.muted}>{t('practice.intro')}</p>
      {first ? (
        <PracticeGeoGame collection={collection.slug} first={first} photoBase={paths.geoPhoto} cardBase={`${paths.home}/cards`} />
      ) : (
        <p className={phone.muted}>{t('none')}</p>
      )}
    </main>
  );
}
