'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/account/SubmitButton';
import { Checkbox } from '@/components/ui/Checkbox';
import { Notice } from '@/components/ui/Notice';
import { TextField } from '@/components/ui/TextField';
import { challengeTitle } from '@/lib/game/challenge-title';
import type { CatalogEntry } from '@/lib/game/challenges';
import type { UpcomingWeek } from '@/lib/game/featured-weeks';
import type { GameRules, MarketRules, PriceRange } from '@/lib/game/rules';
import type { StreakReward } from '@/lib/game/streak';
import { RARITIES, type Rarity } from '@/lib/rarity';
import {
  cancelFeatured,
  planFeatured,
  saveFeaturedShare,
  saveMiniGameRules,
  type RulesState,
  saveChallengeRules,
  saveChallenges,
  saveFusionCosts,
  saveGameRules,
  saveMarketPrices,
  saveMarketRules,
  saveOdds,
  saveResaleValues,
  saveStreakRepair,
  saveStreakRewards,
  saveVisitRules,
} from './actions';
import styles from '../../admin.module.css';

function Result({ state }: { state: RulesState }) {
  const t = useTranslations('Admin.rules');
  if (!state) return null;
  return 'error' in state ? (
    <Notice tone="danger">
      <p>{t(`errors.${state.error}`)}</p>
    </Notice>
  ) : (
    <Notice tone="success">
      <p>{t('saved')}</p>
    </Notice>
  );
}

const RULE_FIELDS = ['cardsPerPack', 'signupPacks', 'refillMinutes', 'maxReserve', 'coinsPerOpening'] as const;

export function GameRulesForm({ rules }: { rules: GameRules }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveGameRules, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {RULE_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`fields.${field}`)}
            name={field}
            type="number"
            inputMode="numeric"
            min={field === 'signupPacks' || field === 'coinsPerOpening' ? 0 : 1}
            required
            defaultValue={rules[field]}
          />
        ))}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveRules')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

export function StreakRewardsForm({ rewards }: { rewards: StreakReward[] }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveStreakRewards, null);
  return (
    <form action={action} className={styles.form}>
      <TextField
        label={t('fields.streakRewards')}
        name="milestones"
        defaultValue={rewards.map((reward) => `${reward.days}:${reward.packs}`).join(', ')}
        hint={t('streakHint')}
      />
      <SubmitButton variant="primary" pending={pending}>
        {t('saveStreak')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

const REPAIR_FIELDS = ['streakRepairCoinsPerDay', 'streakRepairMaxCoins'] as const;

export function StreakRepairForm({ rules }: { rules: GameRules }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveStreakRepair, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {REPAIR_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`fields.${field}`)}
            name={field}
            type="number"
            inputMode="numeric"
            min={1}
            required
            defaultValue={rules[field]}
          />
        ))}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveRepair')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

const VISIT_FIELDS = ['visitRadiusMetres', 'visitMaxAccuracyMetres', 'visitsPerDay'] as const;

export function VisitRulesForm({ rules }: { rules: GameRules }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveVisitRules, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {VISIT_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`fields.${field}`)}
            name={field}
            type="number"
            inputMode="numeric"
            min={1}
            required
            defaultValue={rules[field]}
          />
        ))}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveVisits')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

export function ResaleForm({ values }: { values: Record<Rarity, number> }) {
  const t = useTranslations('Admin.rules');
  const tRarity = useTranslations('Rarity');
  const [state, action, pending] = useActionState(saveResaleValues, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {RARITIES.map((rarity) => (
          <TextField
            key={rarity}
            label={tRarity(rarity)}
            name={rarity}
            type="number"
            inputMode="numeric"
            min={0}
            required
            defaultValue={values[rarity]}
          />
        ))}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveResale')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

const SWITCHES = ['tradesEnabled', 'auctionsEnabled'] as const;
const MARKET_FIELDS = [
  'tradeExpiryHours',
  'tradeMaxCards',
  'auctionFeePercent',
  'bidIncrementPercent',
  'auctionExtensionMinutes',
  'maxActiveAuctions',
] as const;

export function MarketRulesForm({ rules }: { rules: MarketRules }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveMarketRules, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {SWITCHES.map((field) => (
          <Checkbox key={field} name={field} defaultChecked={rules[field]}>
            {t(`fields.${field}`)}
          </Checkbox>
        ))}
      </div>
      <div className={styles.filters}>
        {MARKET_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`fields.${field}`)}
            name={field}
            type="number"
            inputMode="numeric"
            min={field === 'auctionFeePercent' || field === 'auctionExtensionMinutes' ? 0 : 1}
            required
            defaultValue={rules[field]}
          />
        ))}
        <TextField
          label={t('fields.auctionDurationsHours')}
          name="auctionDurationsHours"
          required
          defaultValue={rules.auctionDurationsHours.join(', ')}
          hint={t('durationsHint')}
        />
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveMarket')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

export function MarketPricesForm({ prices }: { prices: Record<Rarity, PriceRange> }) {
  const t = useTranslations('Admin.rules');
  const tRarity = useTranslations('Rarity');
  const [state, action, pending] = useActionState(saveMarketPrices, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {RARITIES.flatMap((rarity) =>
          (['min', 'max'] as const).map((bound) => (
            <TextField
              key={`${rarity}-${bound}`}
              label={t(bound === 'min' ? 'minPrice' : 'maxPrice', { rarity: tRarity(rarity) })}
              name={`${rarity}${bound === 'min' ? 'Min' : 'Max'}`}
              type="number"
              inputMode="numeric"
              min={1}
              required
              defaultValue={prices[rarity][bound]}
            />
          )),
        )}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('savePrices')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

/** Percentages as typed in France: "0,25". */
const asPercent = (perMillion: number) => String(perMillion / 10_000).replace('.', ',');

export function OddsForm({ odds, now }: { odds: Record<Rarity, number>; now: string }) {
  const t = useTranslations('Admin.rules');
  const tRarity = useTranslations('Rarity');
  const [state, action, pending] = useActionState(saveOdds, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {RARITIES.map((rarity) => (
          <TextField
            key={rarity}
            label={t('percentOf', { rarity: tRarity(rarity) })}
            name={rarity}
            inputMode="decimal"
            pattern="\d{1,3}([.,]\d{1,4})?"
            required
            defaultValue={asPercent(odds[rarity])}
          />
        ))}
      </div>
      <TextField label={t('validFrom')} name="validFrom" type="datetime-local" required defaultValue={now} hint={t('validFromHint')} />
      <SubmitButton variant="primary" pending={pending}>
        {t('publishOdds')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

const CHALLENGE_FIELDS = ['challengesPerWeek', 'challengeBonusPacks'] as const;

export function ChallengeRulesForm({ rules }: { rules: GameRules }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveChallengeRules, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {CHALLENGE_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`fields.${field}`)}
            name={field}
            type="number"
            inputMode="numeric"
            min={0}
            required
            defaultValue={rules[field]}
          />
        ))}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveChallengeRules')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

export function ChallengesForm({ catalog }: { catalog: CatalogEntry[] }) {
  const t = useTranslations('Admin.rules');
  const tChallenges = useTranslations('Challenges');
  const tRarity = useTranslations('Rarity');
  const [state, action, pending] = useActionState(saveChallenges, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('challenge')}</th>
              <th scope="col">{t('challengeThreshold')}</th>
              <th scope="col">{t('challengeReward')}</th>
              <th scope="col">{t('challengeActive')}</th>
            </tr>
          </thead>
          <tbody>
            {catalog.map((entry) => (
              <tr key={entry.id}>
                <th scope="row">
                  <input type="hidden" name="id" value={entry.id} />
                  {challengeTitle(tChallenges, tRarity, entry)}
                </th>
                <td>
                  <TextField
                    label={<span className="sr-only">{t('challengeThreshold')}</span>}
                    name={`threshold-${entry.id}`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    required
                    defaultValue={entry.threshold}
                  />
                </td>
                <td>
                  <TextField
                    label={<span className="sr-only">{t('challengeReward')}</span>}
                    name={`reward-${entry.id}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    required
                    defaultValue={entry.rewardCoins}
                  />
                </td>
                <td>
                  <Checkbox name={`active-${entry.id}`} defaultChecked={entry.active}>
                    <span className="sr-only">{t('challengeActive')}</span>
                  </Checkbox>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveChallenges')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

export function FusionCostsForm({ costs }: { costs: Record<Rarity, number | null> }) {
  const t = useTranslations('Admin.rules');
  const tRarity = useTranslations('Rarity');
  const [state, action, pending] = useActionState(saveFusionCosts, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {RARITIES.slice(1).map((rarity, index) => (
          <TextField
            key={rarity}
            label={t('fusionOf', { from: tRarity(rarity), to: tRarity(RARITIES[index]) })}
            name={rarity}
            type="number"
            inputMode="numeric"
            min={0}
            required
            defaultValue={costs[rarity] ?? 0}
          />
        ))}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveFusion')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

const MINI_GAME_FIELDS = [
  'riddleCoinsFirst',
  'riddleCoinsSecond',
  'riddleCoinsThird',
  'geoRoundsPerDay',
  'geoPointsPerCoin',
  'minigameRoundSeconds',
] as const;
const MINI_GAME_MIN: Partial<Record<(typeof MINI_GAME_FIELDS)[number], number>> = { geoRoundsPerDay: 1, geoPointsPerCoin: 1, minigameRoundSeconds: 10 };

export function MiniGameRulesForm({ rules }: { rules: GameRules }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveMiniGameRules, null);
  return (
    <form action={action} className={styles.form}>
      <div className={styles.filters}>
        {MINI_GAME_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`fields.${field}`)}
            name={field}
            type="number"
            inputMode="numeric"
            min={MINI_GAME_MIN[field] ?? 0}
            required
            defaultValue={rules[field]}
          />
        ))}
      </div>
      <SubmitButton variant="primary" pending={pending}>
        {t('saveMiniGames')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

export function FeaturedShareForm({ rules }: { rules: GameRules }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(saveFeaturedShare, null);
  return (
    <form action={action} className={styles.form}>
      <TextField
        label={t('fields.featuredSharePerMillion')}
        name="featuredSharePerMillion"
        inputMode="decimal"
        required
        defaultValue={asPercent(rules.featuredSharePerMillion)}
        hint={t('featuredShareHint')}
      />
      <SubmitButton variant="primary" pending={pending}>
        {t('saveFeaturedShare')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

export interface FeaturedChoices {
  regions: string[];
  departments: { code: string; name: string }[];
}

function CancelFeatured({ week }: { week: string }) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(cancelFeatured, null);
  return (
    <form action={action}>
      <input type="hidden" name="week" value={week} />
      <SubmitButton variant="secondary" pending={pending}>
        {t('featuredCancel')}
      </SubmitButton>
      <Result state={state} />
    </form>
  );
}

/** The next weeks as they stand, the planned ones with a button back to the rotation, then the form to plan one. */
export function FeaturedPlanForm({
  upcoming,
  choices,
  defaultShare,
}: {
  upcoming: (UpcomingWeek & { label: string; themeName: string | null })[];
  choices: FeaturedChoices;
  defaultShare: number;
}) {
  const t = useTranslations('Admin.rules');
  const [state, action, pending] = useActionState(planFeatured, null);
  return (
    <>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('featuredWeek')}</th>
              <th scope="col">{t('featuredTheme')}</th>
              <th scope="col">{t('featuredShare')}</th>
              <th scope="col">
                <span className="sr-only">{t('featuredActions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {upcoming.map((week) => (
              <tr key={week.week}>
                <th scope="row">{week.label}</th>
                <td>
                  {week.themeName ?? t('featuredNone')}
                  {week.theme && !week.theme.planned && ` (${t('featuredRotation')})`}
                </td>
                <td>{week.theme ? `${asPercent(week.theme.sharePerMillion)} %` : '—'}</td>
                <td>{week.theme?.planned && <CancelFeatured week={week.week} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form action={action} className={styles.form}>
        <div className={styles.filters}>
          <div className="field">
            <label htmlFor="featured-week">{t('featuredWeek')}</label>
            <select id="featured-week" name="week" className="input" required>
              {upcoming.map((week) => (
                <option key={week.week} value={week.week}>
                  {week.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="featured-theme">{t('featuredTheme')}</label>
            <select id="featured-theme" name="theme" className="input" required>
              <option value="unesco">{t('featuredUnesco')}</option>
              <optgroup label={t('featuredRegions')}>
                {choices.regions.map((region) => (
                  <option key={region} value={`region:${region}`}>
                    {region}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('featuredDepartments')}>
                {choices.departments.map((department) => (
                  <option key={department.code} value={`department:${department.code}`}>
                    {department.code} · {department.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <TextField
            label={t('featuredShare')}
            name="share"
            inputMode="decimal"
            required
            defaultValue={asPercent(defaultShare || 250_000)}
            hint={t('featuredShareHint')}
          />
        </div>
        <SubmitButton variant="primary" pending={pending}>
          {t('featuredPlan')}
        </SubmitButton>
        <Result state={state} />
      </form>
    </>
  );
}
