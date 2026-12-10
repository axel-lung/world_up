import { randomUUID } from 'node:crypto';
import { ArrowRight, Combine, Copy } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/card/Card';
import { RarityBadge } from '@/components/rarity/Rarity';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Gauge } from '@/components/ui/Gauge';
import { MoreInfo } from '@/components/ui/MoreInfo';
import { Notice } from '@/components/ui/Notice';
import { Sheet } from '@/components/ui/Sheet';
import { ownedCard } from '@/lib/game/collection';
import { fusionOptions, getFusion } from '@/lib/game/fusions';
import { gamePath } from '@/lib/game/paths';
import { getActiveCollection } from '@/lib/game/rules';
import { requireSession } from '@/lib/session';
import phone from '../../../phone.module.css';
import { parseFusionParams } from '../filters';
import styles from '../game.module.css';
import { fuseAction } from './actions';
import own from './page.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Fusion');
  return { title: t('title') };
}

/**
 * Fusing duplicates (decided on 2026-12-07): one row a rarity, from the
 * commonest, with the spare copies the player has against what a fusion
 * takes, and what they lack in the rarity above. A fusion done comes back
 * here with its card on top.
 */
export default async function FusionPage({ params, searchParams }: PageProps<'/c/[collection]/fusion'>) {
  const collection = await getActiveCollection((await params).collection);
  if (!collection) notFound();
  const paths = gamePath(collection.slug);
  const { user } = await requireSession(paths.fusion);
  const outcome = parseFusionParams(await searchParams);
  const now = new Date();

  const [t, tGame, tRarity, tCard, options, fusion] = await Promise.all([
    getTranslations('Fusion'),
    getTranslations('Game'),
    getTranslations('Rarity'),
    getTranslations('Card'),
    fusionOptions(user.id, collection.id, now),
    outcome.fusion ? getFusion(user.id, outcome.fusion) : null,
  ]);
  const card = fusion
    ? await ownedCard(user.id, fusion.cardId, collection.slug, {
        publicDomain: tCard('publicDomain'),
        unknownLicense: tCard('unknownLicense'),
      })
    : null;
  // A new key each time the page renders: sending a form twice fuses once
  const key = randomUUID();

  return (
    <main className={`${styles.page} ${phone.page} ${own.page}`}>
      <header className={phone.head}>
        <h1>{t('heading')}</h1>
        <Link href={`${paths.collection}?tab=duplicates`} className={`${phone.pill} phone-only`}>
          <Copy aria-hidden />
          {t('duplicatesShort')}
        </Link>
      </header>

      {outcome.error && (
        <Notice tone="info">
          <p>{tGame(`errors.${outcome.error}`)}</p>
        </Notice>
      )}

      {/* The card a fusion gave, over the page: the list stays where it was */}
      {fusion && card && (
        <Sheet title={t('resultHeading')} closeHref={paths.fusion}>
          <div className={own.result}>
            <p className={own.resultTag} data-new={fusion.isNew || undefined}>
              {outcome.wished ? t('resultWished') : fusion.isNew ? t('resultNew') : t('resultCopy')}
            </p>
            <div className={own.resultCard}>
              <Card
                card={card.data}
                collection={{ name: collection.name, emblem: collection.emblem }}
                size="large"
                state={card.state}
                copies={card.copies}
                isNew={fusion.isNew}
                href={card.href ?? undefined}
                sizes="(max-width: 720px) 80vw, 320px"
                priority
              />
            </div>
          </div>
        </Sheet>
      )}

      <p className={`${phone.muted} wide-only`}>{t('intro')}</p>
      <MoreInfo summary={t('howItWorks')} className="phone-only">
        <p>{t('intro')}</p>
        <p>{t('keeps')}</p>
      </MoreInfo>

      {options.length === 0 ? (
        <p className={phone.muted}>{t('none')}</p>
      ) : (
        <ul className={own.options}>
          {options.map((option) => {
            const from = tRarity(option.rarity);
            const to = tRarity(option.target);
            const ready = option.spare >= option.cost;
            return (
              <li key={option.rarity} className={own.option} data-ready={ready || undefined}>
                <p className={own.recipe}>
                  <RarityBadge rarity={option.rarity} tilted={false} />
                  <ArrowRight aria-hidden className={own.arrow} />
                  <RarityBadge rarity={option.target} tilted={false} />
                  <span className="sr-only">{t('cost', { cost: option.cost, from, to })}</span>
                </p>
                <div className={`${own.gauge} wide-only`}>
                  <Gauge
                    label={t('spare', { spare: option.spare, cost: option.cost })}
                    value={option.spare / option.cost}
                    size="small"
                    tone={ready ? 'sage' : 'accent'}
                  />
                </div>
                {/* On a phone, a thin bar and the count, so that the five rarities fit the screen */}
                <p className={`${own.meter} phone-only`}>
                  <span className={own.track} data-ready={ready || undefined} aria-hidden="true">
                    <span style={{ width: `${Math.min(100, (option.spare / option.cost) * 100)}%` }} />
                  </span>
                  <span aria-hidden="true">{t('spareShort', { spare: option.spare, cost: option.cost })}</span>
                  <span className="sr-only">{t('spare', { spare: option.spare, cost: option.cost })}</span>
                </p>
                <p className={own.lacking}>{t('lacking', { lacking: option.lacking, to })}</p>
                <form action={fuseAction}>
                  <input type="hidden" name="collection" value={collection.slug} />
                  <input type="hidden" name="rarity" value={option.rarity} />
                  <input type="hidden" name="key" value={key} />
                  <Button
                    type="submit"
                    variant={ready ? 'primary' : 'secondary'}
                    disabled={!ready}
                    block
                    icon={<Combine aria-hidden />}
                    aria-label={t('submitLabel', { cost: option.cost, from, to })}
                  >
                    <span className={own.submitText}>{t('submit')}</span>
                  </Button>
                </form>
              </li>
            );
          })}
        </ul>
      )}

      <p className={`${phone.muted} wide-only`}>{t('keeps')}</p>
      <div className={`${styles.actions} wide-only`}>
        <ButtonLink href={`${paths.collection}?tab=duplicates`} variant="ghost" icon={<Copy aria-hidden />}>
          {t('seeDuplicates')}
        </ButtonLink>
      </div>
    </main>
  );
}
