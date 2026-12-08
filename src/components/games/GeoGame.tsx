'use client';

import { ArrowRight, MapPin, RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { displayName } from '@/components/card/card-format';
import { RarityBadge } from '@/components/rarity/Rarity';
import { Button } from '@/components/ui/Button';
import type { GeoAnswer, GeoRoundResult } from '@/lib/game/geo-games';
import { MAX_GEO_SCORE } from '@/lib/game/geo-game';
import { guessGeoAction, guessPracticeGeoAction, newPracticeGeoAction } from '@/lib/game/minigame-actions';
import { roundedDistance } from '@/lib/map/geo';
import { GuessMap, type Mark, type Point } from './GuessMap';
import styles from './GeoGame.module.css';

type Outcome = Omit<GeoRoundResult, 'position'>;

const asPoint = (lat: number, lon: number): Point => ({ lat, lon });
const markOf = (outcome: Outcome): Mark => ({
  guess: asPoint(outcome.guess.latitude, outcome.guess.longitude),
  answer: asPoint(outcome.answer.latitude, outcome.answer.longitude),
});

function useDistance() {
  const t = useTranslations('Games.geo');
  const format = useFormatter();
  return (metres: number) => {
    const { value, unit } = roundedDistance(metres);
    return t(unit === 'm' ? 'metres' : 'kilometres', { distance: format.number(value) });
  };
}

/** What a guess found: the monument, how far, how many points. */
function RoundOutcome({ outcome, cardHref }: { outcome: Outcome; cardHref: string }) {
  const t = useTranslations('Games');
  const format = useFormatter();
  const distance = useDistance();
  const { answer } = outcome;
  return (
    <div className={styles.outcome} role="status">
      <p className={styles.points}>
        <strong>{format.number(outcome.score)}</strong> / {format.number(MAX_GEO_SCORE)} {t('geo.points')}
      </p>
      <p className={styles.distance}>{t('geo.away', { distance: distance(outcome.distanceMetres) })}</p>
      <div className={styles.monument}>
        <RarityBadge rarity={answer.rarity} tilted={false} />
        <strong>{displayName(answer.name)}</strong>
        {answer.department && <span className={styles.place}>{answer.department}</span>}
      </div>
      <Link href={cardHref} className={styles.cardLink}>
        {t('seeCard')}
      </Link>
      <Credit answer={answer} />
    </div>
  );
}

function Credit({ answer }: { answer: GeoAnswer }) {
  const t = useTranslations('Games');
  return (
    <p className={styles.credit}>
      {t('photoCredit', { author: answer.author ?? t('unknownAuthor'), license: answer.license ?? '' })}{' '}
      {answer.commonsUrl && (
        <a href={answer.commonsUrl} target="_blank" rel="noopener noreferrer">
          {t('commons')}
        </a>
      )}
    </p>
  );
}

/** The photo to place, in an inked frame. */
function Photo({ src, alt }: { src: string; alt: string }) {
  return (
    <figure className={styles.photo}>
      {/* The address names no monument: the route serves the photo */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={src} src={src} alt={alt} />
    </figure>
  );
}

/**
 * The day's game: the photos one after the other, each placed on the map and
 * sent; the server answers with the monument and the points. Once all are
 * placed, the day's score and coins, and every guess on the map.
 */
export function DailyGeoGame({
  collection,
  day,
  rounds,
  results,
  next,
  total,
  coins,
  photoBase,
  cardBase,
}: {
  collection: string;
  day: string;
  rounds: number;
  results: GeoRoundResult[];
  next: number | null;
  total: number;
  coins: number;
  photoBase: string;
  cardBase: string;
}) {
  const t = useTranslations('Games');
  const tGame = useTranslations('Game');
  const format = useFormatter();
  const distance = useDistance();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [placed, setPlaced] = useState<Point | null>(null);
  // The round just played, shown until "Suivante"
  const [shown, setShown] = useState<GeoRoundResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = () => {
    if (!placed || next === null) return;
    startTransition(async () => {
      const result = await guessGeoAction({ collection, day, position: next, lat: placed.lat, lon: placed.lon });
      if (!result.ok) {
        setError(result.error === 'server' ? t('serverError') : tGame(`errors.${result.error}`));
        return;
      }
      setError(null);
      setShown(result);
      setPlaced(null);
      router.refresh();
    });
  };

  if (shown) {
    const finished = shown.position >= rounds;
    return (
      <div className={styles.game}>
        <p className={styles.round}>{t('geo.round', { position: shown.position, rounds })}</p>
        <Photo src={`${photoBase}?day=${day}&position=${shown.position}`} alt={displayName(shown.answer.name)} />
        <GuessMap marks={[markOf(shown)]} pending={null} onPlace={null} />
        <RoundOutcome outcome={shown} cardHref={`${cardBase}/${shown.answer.slug}`} />
        <Button variant="primary" block icon={<ArrowRight aria-hidden />} onClick={() => setShown(null)}>
          {finished ? t('geo.seeScore') : t('geo.nextPhoto')}
        </Button>
      </div>
    );
  }

  if (next === null) {
    return (
      <div className={styles.game}>
        <div className={styles.summary} role="status">
          <p className={styles.points}>
            <strong>{format.number(total)}</strong> / {format.number(MAX_GEO_SCORE * rounds)} {t('geo.points')}
          </p>
          <p>{coins > 0 ? t('geo.doneCoins', { coins }) : t('geo.done')}</p>
        </div>
        <GuessMap marks={results.map(markOf)} pending={null} onPlace={null} />
        <ol className={styles.results}>
          {results.map((result) => (
            <li key={result.position}>
              <MapPin aria-hidden />
              <Link href={`${cardBase}/${result.answer.slug}`}>{displayName(result.answer.name)}</Link>
              <span className={styles.resultMeta}>
                {distance(result.distanceMetres)} · {t('geo.score', { score: format.number(result.score) })}
              </span>
            </li>
          ))}
        </ol>
      </div>
    );
  }

  return (
    <div className={styles.game}>
      <p className={styles.round}>
        {t('geo.round', { position: next, rounds })} · {t('geo.sofar', { total: format.number(total) })}
      </p>
      <Photo src={`${photoBase}?day=${day}&position=${next}`} alt={t('geo.photoAlt')} />
      <p className={styles.hint}>{placed ? t('geo.placedHint') : t('geo.placeHint')}</p>
      <GuessMap marks={[]} pending={placed} onPlace={pending ? null : setPlaced} />
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <Button variant="primary" block disabled={!placed || pending} onClick={send} icon={<MapPin aria-hidden />}>
        {t('geo.send')}
      </Button>
    </div>
  );
}

/** Practice photos, one after the other: nothing is kept, nothing is paid. */
export function PracticeGeoGame({
  collection,
  first,
  photoBase,
  cardBase,
}: {
  collection: string;
  first: string;
  photoBase: string;
  cardBase: string;
}) {
  const t = useTranslations('Games');
  const tGame = useTranslations('Game');
  const format = useFormatter();
  const [token, setToken] = useState(first);
  const [placed, setPlaced] = useState<Point | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [played, setPlayed] = useState({ rounds: 0, points: 0 });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const photo = `${photoBase}?t=${encodeURIComponent(token)}`;

  const fail = (code: string) => setError(code === 'server' ? t('serverError') : tGame(`errors.${code as 'practiceExpired'}`));

  const send = () => {
    if (!placed) return;
    startTransition(async () => {
      const result = await guessPracticeGeoAction({ collection, token, lat: placed.lat, lon: placed.lon });
      if (!result.ok) return fail(result.error);
      setError(null);
      setOutcome(result);
      setPlaced(null);
      setPlayed((p) => ({ rounds: p.rounds + 1, points: p.points + result.score }));
    });
  };

  const next = () =>
    startTransition(async () => {
      const result = await newPracticeGeoAction({ collection });
      if (!result.ok) return fail(result.error);
      setError(null);
      setToken(result.token);
      setOutcome(null);
    });

  return (
    <div className={styles.game}>
      <p className={styles.round}>
        {t('practice.geoScore', { rounds: played.rounds, points: format.number(played.points) })}
      </p>
      <Photo src={photo} alt={outcome ? displayName(outcome.answer.name) : t('geo.photoAlt')} />
      {!outcome && <p className={styles.hint}>{placed ? t('geo.placedHint') : t('geo.placeHint')}</p>}
      <GuessMap marks={outcome ? [markOf(outcome)] : []} pending={outcome ? null : placed} onPlace={outcome || pending ? null : setPlaced} />
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {outcome ? (
        <>
          <RoundOutcome outcome={outcome} cardHref={`${cardBase}/${outcome.answer.slug}`} />
          <Button variant="primary" block icon={<RotateCw aria-hidden />} onClick={next} disabled={pending}>
            {t('practice.nextPhoto')}
          </Button>
        </>
      ) : (
        <Button variant="primary" block disabled={!placed || pending} onClick={send} icon={<MapPin aria-hidden />}>
          {t('geo.send')}
        </Button>
      )}
    </div>
  );
}
