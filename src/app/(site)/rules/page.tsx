import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { getFormatter, getTranslations } from 'next-intl/server';
import { db } from '@/db';
import { achievements } from '@/db/schema';
import { DEFAULT_COLLECTION_SLUG } from '@/lib/collections';
import { achievementTitle } from '@/lib/game/achievement-title';
import { gamePath } from '@/lib/game/paths';
import {
  getActiveCollection,
  getFusionCosts,
  getGameRules,
  getMarketPrices,
  getMarketRules,
  getResaleValues,
  getStreakRewards,
} from '@/lib/game/rules';
import { MAX_VISIT_RADIUS_METRES } from '@/lib/game/visit';
import { WISHLIST_MAX } from '@/lib/game/wishlist';
import { RARITIES } from '@/lib/rarity';
import styles from '../info.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Rules');
  return { title: t('title'), description: t('description') };
}

/** The rules as the server applies them: every figure is read from the database. */
export default async function RulesPage() {
  const collection = await getActiveCollection(DEFAULT_COLLECTION_SLUG);
  if (!collection) notFound();
  const [t, tRarity, tAchievement, format, rules, streak, resale, list, market, prices, fusion] = await Promise.all([
    getTranslations('Rules'),
    getTranslations('Rarity'),
    getTranslations('Achievements'),
    getFormatter(),
    getGameRules(db, collection.id),
    getStreakRewards(db, collection.id),
    getResaleValues(db, collection.id),
    db.select().from(achievements).where(eq(achievements.collectionId, collection.id)).orderBy(asc(achievements.position)),
    getMarketRules(db, collection.id),
    getMarketPrices(db, collection.id),
    getFusionCosts(db, collection.id),
  ]);
  const fusible = RARITIES.slice(1)
    .map((rarity, index) => ({ rarity, target: RARITIES[index], copies: fusion[rarity] }))
    .filter((entry) => entry.copies !== null)
    .reverse();
  const durations = format.list(market.auctionDurationsHours.map(String), { type: 'disjunction' });

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1>{t('title')}</h1>
        <p>{t('intro', { collection: collection.name })}</p>
      </header>

      <section className={styles.section} aria-labelledby="packs-heading">
        <h2 id="packs-heading">{t('packsHeading')}</h2>
        <ul>
          <li>{t('packsStart', { packs: rules.signupPacks, cards: rules.cardsPerPack })}</li>
          <li>{t('packsRefill', { minutes: rules.refillMinutes, max: rules.maxReserve })}</li>
          <li>{t('packsFull')}</li>
          <li>{t.rich('packsDraw', { odds: (chunks) => <Link href="/odds">{chunks}</Link> })}</li>
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="streak-heading">
        <h2 id="streak-heading">{t('streakHeading')}</h2>
        <p>{t('streakRule')}</p>
        <p>{t('streakRepair', { perDay: rules.streakRepairCoinsPerDay, max: rules.streakRepairMaxCoins })}</p>
        <p>{t('streakReminder')}</p>
        {streak.length > 0 && (
          <>
            <p>{t('streakRewards')}</p>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className="sr-only">{t('streakCaption')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('streakDays')}</th>
                    <th scope="col" className={styles.number}>
                      {t('streakPacks')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {streak.map((reward) => (
                    <tr key={reward.days}>
                      <th scope="row">{t('streakDaysValue', { days: reward.days })}</th>
                      <td className={styles.number}>{t('streakPacksValue', { packs: reward.packs })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className={styles.section} aria-labelledby="collection-heading">
        <h2 id="collection-heading">{t('collectionHeading')}</h2>
        <ul>
          <li>{t('collectionSeries')}</li>
          <li>{t('collectionMissing')}</li>
          <li>{t('collectionDuplicates')}</li>
          <li>{t('collectionWishlist', { max: WISHLIST_MAX })}</li>
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="fusion-heading">
        <h2 id="fusion-heading">{t('fusionHeading')}</h2>
        <ul>
          <li>{t('fusionHow')}</li>
          <li>{t('fusionKeeps')}</li>
        </ul>
        {fusible.length > 0 && (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="sr-only">{t('fusionCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('fusionGiven')}</th>
                  <th scope="col">{t('fusionObtained')}</th>
                </tr>
              </thead>
              <tbody>
                {fusible.map((entry) => (
                  <tr key={entry.rarity}>
                    <th scope="row">{t('fusionCopies', { copies: entry.copies!, rarity: tRarity(entry.rarity) })}</th>
                    <td>{t('fusionCard', { rarity: tRarity(entry.target) })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.section} aria-labelledby="challenges-heading">
        <h2 id="challenges-heading">{t('challengesHeading')}</h2>
        <ul>
          <li>{t('challengesHow', { count: rules.challengesPerWeek })}</li>
          <li>{t('challengesClaim')}</li>
          {rules.challengeBonusPacks > 0 && <li>{t('challengesBonus', { packs: rules.challengeBonusPacks })}</li>}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="games-heading">
        <h2 id="games-heading">{t('gamesHeading')}</h2>
        <ul>
          <li>
            {t('gamesRiddle', {
              first: rules.riddleCoinsFirst,
              second: rules.riddleCoinsSecond,
              third: rules.riddleCoinsThird,
            })}
          </li>
          <li>{t('gamesGeo', { rounds: rules.geoRoundsPerDay, points: rules.geoPointsPerCoin })}</li>
          <li>{t('gamesClock', { seconds: rules.minigameRoundSeconds })}</li>
          <li>{t('gamesSame')}</li>
          <li>{t('gamesPractice')}</li>
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="featured-heading">
        <h2 id="featured-heading">{t('featuredHeading')}</h2>
        <ul>
          <li>{t.rich('featuredHow', { odds: (chunks) => <Link href="/odds#featured">{chunks}</Link> })}</li>
          {rules.featuredSharePerMillion > 0 && (
            <li>{t('featuredRotation', { share: rules.featuredSharePerMillion / 10_000 })}</li>
          )}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="visits-heading">
        <h2 id="visits-heading">{t('visitsHeading')}</h2>
        <ul>
          <li>
            {t.rich('visitsHow', {
              radius: rules.visitRadiusMetres,
              map: (chunks) => <Link href={gamePath(collection.slug).map}>{chunks}</Link>,
            })}
          </li>
          <li>{t('visitsOnce', { perDay: rules.visitsPerDay })}</li>
          <li>{t('visitsAccuracy', { accuracy: rules.visitMaxAccuracyMetres, max: MAX_VISIT_RADIUS_METRES })}</li>
          <li>{t('visitsTravel')}</li>
          <li>{t('visitsPrivate')}</li>
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="coins-heading">
        <h2 id="coins-heading">{t('coinsHeading')}</h2>
        <p>{t('coinsIntro', { opening: rules.coinsPerOpening })}</p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <caption className="sr-only">{t('resaleCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('rarity')}</th>
                <th scope="col" className={styles.number}>
                  {t('resaleValue')}
                </th>
              </tr>
            </thead>
            <tbody>
              {RARITIES.map((rarity) => (
                <tr key={rarity}>
                  <th scope="row">{tRarity(rarity)}</th>
                  <td className={styles.number}>{t('coins', { count: resale[rarity] })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.muted}>{t('noMoneyValue')}</p>
      </section>

      {list.length > 0 && (
        <section className={styles.section} aria-labelledby="achievements-heading">
          <h2 id="achievements-heading">{t('achievementsHeading')}</h2>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="sr-only">{t('achievementsHeading')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('achievement')}</th>
                  <th scope="col" className={styles.number}>
                    {t('reward')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((achievement) => (
                  <tr key={achievement.id}>
                    <td>{achievementTitle(tAchievement, tRarity, achievement)}</td>
                    <td className={styles.number}>{t('coins', { count: achievement.rewardCoins })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className={styles.section} aria-labelledby="trades-heading">
        <h2 id="trades-heading">{t('tradesHeading')}</h2>
        <p>{t.rich('tradesFriends', { friends: (chunks) => <Link href="/friends">{chunks}</Link> })}</p>
        <p>{t('tradesHow', { max: market.tradeMaxCards })}</p>
        <p>{t('tradesReserved', { hours: market.tradeExpiryHours })}</p>
      </section>

      <section className={styles.section} aria-labelledby="auctions-heading">
        <h2 id="auctions-heading">{t('auctionsHeading')}</h2>
        <p>
          {t.rich('auctionsHow', {
            market: (chunks) => <Link href={gamePath(collection.slug).market}>{chunks}</Link>,
            durations: t('durations', { list: durations }),
          })}
        </p>
        <p>{t('auctionsBid', { step: market.bidIncrementPercent })}</p>
        <p>{t('auctionsHeld')}</p>
        <p>{t('auctionsEnd', { minutes: market.auctionExtensionMinutes })}</p>
        <p>{t('auctionsFee', { percent: market.auctionFeePercent, max: market.maxActiveAuctions })}</p>
        <p>{t('auctionsPrices')}</p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <caption className="sr-only">{t('pricesCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('rarity')}</th>
                <th scope="col" className={styles.number}>
                  {t('minPrice')}
                </th>
                <th scope="col" className={styles.number}>
                  {t('maxPrice')}
                </th>
              </tr>
            </thead>
            <tbody>
              {RARITIES.map((rarity) => (
                <tr key={rarity}>
                  <th scope="row">{tRarity(rarity)}</th>
                  <td className={styles.number}>{t('coins', { count: prices[rarity].min })}</td>
                  <td className={styles.number}>{t('coins', { count: prices[rarity].max })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="leaderboard-heading">
        <h2 id="leaderboard-heading">{t('leaderboardHeading')}</h2>
        <p>{t.rich('leaderboardRule', { link: (chunks) => <Link href="/leaderboard">{chunks}</Link> })}</p>
      </section>

      <p className={styles.muted}>{t('serverDecides')}</p>
    </main>
  );
}
