import { Brain, ChevronRight, Dumbbell, MapPinned } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { geoDayDone } from '@/lib/game/geo-games';
import { gamePath } from '@/lib/game/paths';
import { riddleDone } from '@/lib/game/riddles';
import { db } from '@/db';
import { getActiveCollection, getGameRules } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../phone.module.css';
import styles from '../game.module.css';
import own from './games.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Games');
  return { title: t('title') };
}

/**
 * The mini-games (decided on 2026-12-08): "Quel est ce monument ?" and "Où
 * est-ce ?", each a game of the day that pays coins and a practice that pays
 * nothing.
 */
export default async function GamesPage({ params }: PageProps<'/c/[collection]/games'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.games);
  const now = new Date();
  const [t, rules, riddle, geo] = await Promise.all([
    getTranslations('Games'),
    getGameRules(db, collection.id),
    riddleDone(user.id, collection.id, now),
    geoDayDone(user.id, collection.id, now),
  ]);

  const row = (href: string, icon: ReactNode, title: string, meta: string, tone: 'accent' | 'sage') => (
    <li>
      <Link href={href} className={phone.row}>
        <span className={phone.disc} data-tone={tone} aria-hidden="true">
          {icon}
        </span>
        <span className={phone.rowText}>
          <span className={phone.rowTitle}>{title}</span>
          <span className={phone.rowMeta}>{meta}</span>
        </span>
        <ChevronRight aria-hidden className={phone.chevron} />
      </Link>
    </li>
  );

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`}>
      <header className={phone.head}>
        <h1>{t('title')}</h1>
      </header>
      <p className={phone.muted}>{t('intro')}</p>

      <section className={own.game} aria-labelledby="riddle-heading">
        <h2 id="riddle-heading" className={phone.groupTitle}>
          {t('riddle.title')}
        </h2>
        <p className={phone.muted}>{t('riddle.intro')}</p>
        <ul className={phone.rows}>
          {row(
            paths.riddle,
            <Brain />,
            t('riddle.today'),
            riddle ? t('doneToday') : t('riddle.stake', { coins: rules.riddleCoinsFirst }),
            riddle ? 'sage' : 'accent',
          )}
          {row(paths.riddlePractice, <Dumbbell />, t('practice.title'), t('practice.meta'), 'accent')}
        </ul>
      </section>

      <section className={own.game} aria-labelledby="geo-heading">
        <h2 id="geo-heading" className={phone.groupTitle}>
          {t('geo.title')}
        </h2>
        <p className={phone.muted}>{t('geo.intro', { rounds: rules.geoRoundsPerDay })}</p>
        <ul className={phone.rows}>
          {row(
            paths.geo,
            <MapPinned />,
            t('geo.today'),
            geo ? t('doneToday') : t('geo.stake', { rounds: rules.geoRoundsPerDay, points: rules.geoPointsPerCoin }),
            geo ? 'sage' : 'accent',
          )}
          {row(paths.geoPractice, <Dumbbell />, t('practice.title'), t('practice.meta'), 'accent')}
        </ul>
      </section>
    </main>
  );
}
