import { Brain, Check, Coins, Dumbbell, Images, MapPinned, Play, Timer } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ButtonLink } from '@/components/ui/Button';
import { db } from '@/db';
import { geoDayDone } from '@/lib/game/geo-games';
import { gamePath } from '@/lib/game/paths';
import { riddleDone } from '@/lib/game/riddles';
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
 * nothing, every step against the clock (2026-12-09).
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

  const tile = (input: {
    id: string;
    icon: ReactNode;
    title: string;
    intro: string;
    facts: { icon: ReactNode; text: string }[];
    done: boolean;
    play: string;
    practice: string;
  }) => (
    <section className={own.tile} aria-labelledby={`${input.id}-heading`}>
      <div className={own.tileHead}>
        <span className={own.emblem} data-done={input.done || undefined} aria-hidden="true">
          {input.done ? <Check /> : input.icon}
        </span>
        <h2 id={`${input.id}-heading`}>{input.title}</h2>
      </div>
      <p>{input.intro}</p>
      <ul className={own.facts}>
        {input.facts.map((fact) => (
          <li key={fact.text}>
            {fact.icon}
            {fact.text}
          </li>
        ))}
      </ul>
      {input.done && <p className={own.done}>{t('doneToday')}</p>}
      <div className={own.actions}>
        <ButtonLink href={input.play} variant={input.done ? 'secondary' : 'primary'} icon={input.done ? undefined : <Play aria-hidden />}>
          {input.done ? t('seeResult') : t('playToday')}
        </ButtonLink>
        <ButtonLink href={input.practice} icon={<Dumbbell aria-hidden />}>
          {t('practice.title')}
        </ButtonLink>
      </div>
    </section>
  );

  const clock = { icon: <Timer aria-hidden />, text: t('clockFact', { seconds: rules.minigameRoundSeconds }) };
  return (
    <main className={`${styles.page} ${phone.page} ${own.page} ${own.wide}`}>
      <header className={phone.head}>
        <h1>{t('title')}</h1>
      </header>
      <p className={phone.muted}>{t('intro')}</p>
      <div className={own.games}>
        {tile({
          id: 'riddle',
          icon: <Brain />,
          title: t('riddle.title'),
          intro: t('riddle.intro'),
          facts: [clock, { icon: <Coins aria-hidden />, text: t('riddle.coinsFact', { coins: rules.riddleCoinsFirst }) }],
          done: riddle,
          play: paths.riddle,
          practice: paths.riddlePractice,
        })}
        {tile({
          id: 'geo',
          icon: <MapPinned />,
          title: t('geo.title'),
          intro: t('geo.intro', { rounds: rules.geoRoundsPerDay }),
          facts: [
            { icon: <Images aria-hidden />, text: t('geo.roundsFact', { rounds: rules.geoRoundsPerDay }) },
            clock,
            { icon: <Coins aria-hidden />, text: t('geo.coinsFact', { points: rules.geoPointsPerCoin }) },
          ],
          done: geo,
          play: paths.geo,
          practice: paths.geoPractice,
        })}
      </div>
    </main>
  );
}
