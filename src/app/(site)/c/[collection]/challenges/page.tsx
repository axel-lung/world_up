import {
  ArrowLeftRight,
  CalendarDays,
  Check,
  Coins,
  Combine,
  Gem,
  Gift,
  MapPin,
  PackageOpen,
  Sparkles,
} from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Gauge } from '@/components/ui/Gauge';
import { Notice } from '@/components/ui/Notice';
import { challengeTitle } from '@/lib/game/challenge-title';
import { type ChallengeKind, type ChallengeView, getPlayerChallenges, type WeekView } from '@/lib/game/challenges';
import { gamePath } from '@/lib/game/paths';
import { getActiveCollection } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../phone.module.css';
import { parseClaimParams } from '../filters';
import styles from '../game.module.css';
import { claimChallengeAction } from './actions';
import own from './page.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Challenges');
  return { title: t('title') };
}

const ICONS: Record<ChallengeKind, ReactNode> = {
  packs_opened: <PackageOpen />,
  days_played: <CalendarDays />,
  new_cards: <Sparkles />,
  rarity_drawn: <Gem />,
  duplicates_resold: <Coins />,
  fusions: <Combine />,
  trades_completed: <ArrowLeftRight />,
  visits: <MapPin />,
};

/**
 * The week's challenges (decided on 2026-12-07): the same for every player,
 * each with the player's progress and its coins, claimed with a button once
 * done; the bonus packs for claiming them all; then last week's done but not
 * claimed, which can still be until Sunday.
 */
export default async function ChallengesPage({ params, searchParams }: PageProps<'/c/[collection]/challenges'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.challenges);
  const outcome = parseClaimParams(await searchParams);
  const now = new Date();

  const [t, tGame, tRarity, format, challenges] = await Promise.all([
    getTranslations('Challenges'),
    getTranslations('Game'),
    getTranslations('Rarity'),
    getFormatter(),
    getPlayerChallenges(user.id, collection.id, now),
  ]);
  const { current, previous, endsAt } = challenges;

  const row = (week: string, challenge: ChallengeView) => {
    const title = challengeTitle(t, tRarity, challenge);
    return (
      <li key={`${week}-${challenge.position}`} className={own.challenge} data-claimed={challenge.claimed || undefined}>
        <span className={phone.disc} data-tone={challenge.done ? 'sage' : 'accent'} aria-hidden="true">
          {challenge.claimed ? <Check /> : ICONS[challenge.kind]}
        </span>
        <div className={own.body}>
          <Gauge
            label={title}
            value={challenge.progress / challenge.threshold}
            valueText={`${format.number(challenge.progress)} / ${format.number(challenge.threshold)}`}
            size="small"
            tone={challenge.done ? 'sage' : 'accent'}
          />
          <span className={own.reward}>{tGame('reward', { coins: challenge.rewardCoins })}</span>
        </div>
        {challenge.claimed ? (
          <span className={own.claimed}>{t('claimed')}</span>
        ) : (
          challenge.done && (
            <form action={claimChallengeAction} className={own.claim}>
              <input type="hidden" name="collection" value={collection.slug} />
              <input type="hidden" name="week" value={week} />
              <input type="hidden" name="position" value={challenge.position} />
              <Button type="submit" variant="primary" aria-label={t('claimLabel', { coins: challenge.rewardCoins, title })}>
                {t('claim')}
              </Button>
            </form>
          )
        )}
      </li>
    );
  };

  const weekList = (view: WeekView, claimableOnly = false) => (
    <ul className={own.list}>
      {view.challenges
        .filter((challenge) => !claimableOnly || (challenge.done && !challenge.claimed))
        .map((challenge) => row(view.week, challenge))}
    </ul>
  );

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`}>
      <header className={phone.head}>
        <div className={phone.headTitles}>
          <h1>{t('title')}</h1>
          <span className={phone.headAside}>{t('endsIn', { when: format.relativeTime(endsAt, now) })}</span>
        </div>
      </header>

      {outcome.error && (
        <Notice tone="info">
          <p>{tGame(`errors.${outcome.error}`)}</p>
        </Notice>
      )}
      {outcome.coins !== null && (
        <Notice tone="success" toast>
          <p>
            {outcome.packs > 0
              ? t('claimedBonusToast', { coins: outcome.coins, packs: outcome.packs })
              : t('claimedToast', { coins: outcome.coins })}
          </p>
        </Notice>
      )}

      <p className={phone.muted}>{t('intro')}</p>

      {current.challenges.length === 0 ? (
        <p className={phone.muted}>{t('none')}</p>
      ) : (
        <>
          {weekList(current)}
          {current.bonusPacks > 0 && (
            <p className={own.bonus} data-claimed={current.bonusClaimed || undefined}>
              <Gift aria-hidden />
              <span>
                {current.bonusClaimed
                  ? t('bonusClaimed', { packs: current.bonusPacks })
                  : t('bonus', { count: current.challenges.length, packs: current.bonusPacks })}
              </span>
            </p>
          )}
        </>
      )}

      {previous && (
        <section className={own.previous} aria-labelledby="previous-heading">
          <h2 id="previous-heading" className={phone.groupTitle}>
            {t('previousHeading')}
          </h2>
          <p className={phone.muted}>{t('previousIntro')}</p>
          {weekList(previous, true)}
        </section>
      )}
    </main>
  );
}
