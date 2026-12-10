'use client';

import { ArrowRight, MapPin, MapPinned, RotateCw, Trophy } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { displayName } from '@/components/card/card-format';
import { RarityBadge } from '@/components/rarity/Rarity';
import { Button, ButtonLink } from '@/components/ui/Button';
import { playEffect } from '@/lib/effects';
import type { GameErrorCode } from '@/lib/game/game-error';
import type { GeoAnswer, GeoDayView, GeoRoundResult } from '@/lib/game/geo-games';
import { MAX_GEO_SCORE } from '@/lib/game/geo-game';
import { guessGeoAction, guessPracticeGeoAction, newPracticeGeoAction, startGeoRoundAction } from '@/lib/game/minigame-actions';
import { roundedDistance } from '@/lib/map/geo';
import { GameHead, GameLobby, ZoomablePhoto } from './GameFrame';
import { GuessMap, type Mark, type Point } from './GuessMap';
import { RoundTimer } from './RoundTimer';
import styles from './GeoGame.module.css';

type Outcome = Omit<GeoRoundResult, 'position'>;

const markOf = (outcome: Outcome): Mark => ({
  guess: outcome.guess ? { lat: outcome.guess.latitude, lon: outcome.guess.longitude } : undefined,
  answer: { lat: outcome.answer.latitude, lon: outcome.answer.longitude },
});

const toAction = (point: Point | null) => (point ? { lat: point.lat, lon: point.lon } : null);

function useErrorText() {
  const t = useTranslations('Games');
  const tGame = useTranslations('Game');
  return (error: GameErrorCode | 'server') => (error === 'server' ? t('serverError') : tGame(`errors.${error}`));
}

function useDistance() {
  const t = useTranslations('Games.geo');
  const format = useFormatter();
  return (metres: number) => {
    const { value, unit } = roundedDistance(metres);
    return t(unit === 'm' ? 'metres' : 'kilometres', { distance: format.number(value) });
  };
}

/** The sound of a photo placed: a fine guess rings, a far one buzzes, none sighs. */
function soundOf(outcome: Outcome) {
  if (!outcome.guess) playEffect('timeout');
  else if (outcome.score >= MAX_GEO_SCORE / 2) playEffect('right');
  else playEffect('done');
}

/** What a guess found: the points, how far, the monument. */
function RoundOutcome({ outcome, cardHref }: { outcome: Outcome; cardHref: string }) {
  const t = useTranslations('Games');
  const format = useFormatter();
  const distance = useDistance();
  const { answer } = outcome;
  return (
    <div className={styles.outcome} role="status" data-tone={outcome.guess ? undefined : 'late'}>
      <p className={styles.points}>
        <strong>{format.number(outcome.score)}</strong> / {format.number(MAX_GEO_SCORE)} {t('geo.points')}
      </p>
      <p className={styles.distance}>
        {outcome.distanceMetres === null ? t('geo.timeUp') : t('geo.away', { distance: distance(outcome.distanceMetres) })}
      </p>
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

/** A photo against the clock: the photo (a tap enlarges it), the map, the button that sends the point. */
function PlayBoard({
  photo,
  placed,
  onPlace,
  onSend,
  pending,
  error,
}: {
  photo: string;
  placed: Point | null;
  onPlace: ((point: Point) => void) | null;
  onSend: () => void;
  pending: boolean;
  error: string | null;
}) {
  const t = useTranslations('Games');
  return (
    <div className={styles.play} data-fit>
      <ZoomablePhoto src={photo} alt={t('geo.photoAlt')} className={styles.playPhoto} />
      <div className={styles.playMap}>
        <GuessMap marks={[]} pending={placed} onPlace={onPlace} compact="play" />
      </div>
      <div className={styles.playSend}>
        <p className={styles.hint}>{placed ? t('geo.placedHint') : t('geo.placeHint')}</p>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <Button variant="primary" size="large" block disabled={!placed || pending} onClick={onSend} icon={<MapPin aria-hidden />}>
          {t('geo.send')}
        </Button>
      </div>
    </div>
  );
}

/** A photo placed: the map with the guess and the monument, the points, and the way on. */
function ResultBoard({
  outcome,
  photo,
  cardHref,
  next,
  onNext,
  pending,
  error,
}: {
  outcome: Outcome;
  photo: string;
  cardHref: string;
  next: string;
  onNext: () => void;
  pending: boolean;
  error: string | null;
}) {
  const t = useTranslations('Games');
  return (
    <div className={styles.resultBoard} data-fit>
      <div className={styles.resultRow}>
        <ZoomablePhoto src={photo} alt={displayName(outcome.answer.name)} className={styles.resultPhoto} />
        <RoundOutcome outcome={outcome} cardHref={cardHref} />
      </div>
      <div className={styles.resultMap}>
        <GuessMap marks={[markOf(outcome)]} pending={null} onPlace={null} compact="result" focus={markOf(outcome)} />
      </div>
      <div className={styles.resultNext}>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <Button variant="primary" size="large" block icon={<ArrowRight aria-hidden />} onClick={onNext} disabled={pending}>
          {next}
        </Button>
      </div>
    </div>
  );
}

/** Small dots for the day's photos: played (moss, copper or empty by score), the one now, those to come. */
function Progress({ rounds, results, current }: { rounds: number; results: GeoRoundResult[]; current: number | null }) {
  return (
    <span className={styles.dots} aria-hidden="true">
      {Array.from({ length: rounds }, (_, index) => {
        const result = results.find((entry) => entry.position === index + 1);
        const state = result ? (result.score >= MAX_GEO_SCORE / 2 ? 'good' : result.score > 0 ? 'fair' : 'none') : current === index + 1 ? 'now' : undefined;
        return <span key={index} className={styles.dot} data-state={state} />;
      })}
    </span>
  );
}

/**
 * The day's game (decided on 2026-12-08; its clock on 2026-12-09): the
 * screen before it, then each photo against the clock, placed on the map and
 * sent, the server answering with the monument and the points; at the end,
 * the day's score and coins.
 */
export function DailyGeoGame({
  collection,
  view,
  photoBase,
  cardBase,
  backHref,
  practiceHref,
}: {
  collection: string;
  view: GeoDayView;
  photoBase: string;
  cardBase: string;
  backHref: string;
  practiceHref: string;
}) {
  const t = useTranslations('Games');
  const format = useFormatter();
  const distance = useDistance();
  const errorText = useErrorText();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [placed, setPlaced] = useState<Point | null>(null);
  // The photo just played, shown until "Photo suivante"
  const [shown, setShown] = useState<GeoRoundResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { day, rounds, results, next } = view;
  const photoOf = (position: number) => `${photoBase}?day=${day}&position=${position}`;
  const title = t('geo.title');

  const start = (position: number) =>
    startTransition(async () => {
      const result = await startGeoRoundAction({ collection, day, position });
      if (!result.ok) return setError(errorText(result.error));
      setError(null);
      setShown(null);
      setPlaced(null);
      router.refresh();
    });

  const send = (point: Point | null) => {
    if (next === null) return;
    startTransition(async () => {
      const result = await guessGeoAction({ collection, day, position: next, point: toAction(point) });
      if (!result.ok) return setError(errorText(result.error));
      soundOf(result);
      setError(null);
      setShown(result);
      setPlaced(null);
      router.refresh();
    });
  };

  // A photo just placed, or the last one when the page comes back between two
  const last = shown ?? (!view.running && next !== null && results.length > 0 ? results[results.length - 1] : null);
  if (last) {
    const finished = last.position >= rounds;
    return (
      <>
        <GameHead title={title} backHref={backHref} playing immersive={!finished}>
          <span className={styles.round}>
            {t('geo.round', { position: last.position, rounds })} · {t('geo.sofar', { total: format.number(view.total) })}
          </span>
          <Progress rounds={rounds} results={results} current={null} />
        </GameHead>
        <ResultBoard
          outcome={last}
          photo={photoOf(last.position)}
          cardHref={`${cardBase}/${last.answer.slug}`}
          next={finished ? t('geo.seeScore') : t('geo.nextPhoto', { position: last.position + 1, rounds })}
          onNext={() => (finished || next === null ? setShown(null) : start(next))}
          pending={pending}
          error={error}
        />
      </>
    );
  }

  if (next === null) {
    return (
      <>
        <GameHead title={title} backHref={backHref}>
          <Progress rounds={rounds} results={results} current={null} />
        </GameHead>
        <div className={styles.final} data-fit>
          <div className={styles.summary} role="status">
            <Trophy aria-hidden className={styles.trophy} />
            <p className={styles.points}>
              <strong>{format.number(view.total)}</strong> / {format.number(MAX_GEO_SCORE * rounds)} {t('geo.points')}
            </p>
            {view.coins > 0 && <p className={styles.coins}>+{t('coins', { coins: view.coins })}</p>}
            <p className={styles.summaryNext}>{t('geo.comeBack')}</p>
          </div>
          <div className={styles.finalMap}>
            <GuessMap marks={results.map(markOf)} pending={null} onPlace={null} compact="result" />
          </div>
          <ol className={styles.results}>
            {results.map((result) => (
              <li key={result.position}>
                <MapPin aria-hidden />
                <Link href={`${cardBase}/${result.answer.slug}`}>{displayName(result.answer.name)}</Link>
                <span className={styles.resultMeta}>
                  {result.distanceMetres === null ? t('geo.timeUpShort') : distance(result.distanceMetres)} ·{' '}
                  {t('geo.score', { score: format.number(result.score) })}
                </span>
                <span className={styles.bar} aria-hidden="true">
                  <span style={{ transform: `scaleX(${result.score / MAX_GEO_SCORE})` }} />
                </span>
              </li>
            ))}
          </ol>
          <div className={styles.after}>
            <ButtonLink href={practiceHref} icon={<RotateCw aria-hidden />}>
              {t('practice.title')}
            </ButtonLink>
            <ButtonLink href={backHref}>{t('otherGames')}</ButtonLink>
          </div>
        </div>
      </>
    );
  }

  if (!view.running) {
    return (
      <>
        <GameHead title={title} backHref={backHref} />
        <GameLobby
          icon={<MapPinned />}
          lead={t('geo.lead', { rounds })}
          rules={[
            t('geo.ruleClock', { seconds: view.seconds }),
            t('geo.rulePoints'),
            t('geo.ruleCoins', { points: view.pointsPerCoin }),
          ]}
          start={t('start')}
          onStart={() => start(next)}
          pending={pending}
          error={error}
        >
          <Link href={practiceHref} className={styles.practiceLink}>
            {t('practice.tryFirst')}
          </Link>
        </GameLobby>
      </>
    );
  }

  return (
    <>
      <GameHead title={title} backHref={backHref} playing>
        <span className={styles.barRound}>
          {next}/{rounds}
        </span>
        <RoundTimer key={next} remainingMs={view.remainingMs} seconds={view.seconds} onExpire={() => send(placed)} stopped={pending} />
      </GameHead>
      <PlayBoard
        photo={photoOf(next)}
        placed={placed}
        onPlace={pending ? null : setPlaced}
        onSend={() => send(placed)}
        pending={pending}
        error={error}
      />
    </>
  );
}

/**
 * Practice photos, one after the other, against the same clock: nothing is
 * kept, nothing is paid, so the page keeps the clock. At zero the point placed
 * is sent, or none.
 */
export function PracticeGeoGame({
  collection,
  first,
  seconds,
  photoBase,
  cardBase,
  backHref,
}: {
  collection: string;
  first: string;
  seconds: number;
  photoBase: string;
  cardBase: string;
  backHref: string;
}) {
  const t = useTranslations('Games');
  const format = useFormatter();
  const errorText = useErrorText();
  const [token, setToken] = useState(first);
  const [placed, setPlaced] = useState<Point | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [played, setPlayed] = useState({ rounds: 0, points: 0 });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const photo = `${photoBase}?t=${encodeURIComponent(token)}`;

  const send = (point: Point | null) =>
    startTransition(async () => {
      const result = await guessPracticeGeoAction({ collection, token, point: toAction(point) });
      if (!result.ok) return setError(errorText(result.error));
      soundOf(result);
      setError(null);
      setOutcome(result);
      setPlaced(null);
      setPlayed((p) => ({ rounds: p.rounds + 1, points: p.points + result.score }));
    });

  const next = () =>
    startTransition(async () => {
      const result = await newPracticeGeoAction({ collection });
      if (!result.ok) return setError(errorText(result.error));
      setError(null);
      setToken(result.token);
      setOutcome(null);
    });

  const tally = t('practice.geoScore', { rounds: played.rounds, points: format.number(played.points) });
  if (outcome) {
    return (
      <>
        <GameHead title={t('practice.geoTitle')} backHref={backHref} playing>
          <span className={styles.round}>{tally}</span>
        </GameHead>
        <ResultBoard
          outcome={outcome}
          photo={photo}
          cardHref={`${cardBase}/${outcome.answer.slug}`}
          next={t('practice.nextPhoto')}
          onNext={next}
          pending={pending}
          error={error}
        />
      </>
    );
  }
  return (
    <>
      <GameHead title={t('practice.geoTitle')} backHref={backHref} playing>
        <span className={styles.barRound}>{t('practice.badge')}</span>
        <RoundTimer key={token} remainingMs={seconds * 1000} seconds={seconds} onExpire={() => send(placed)} stopped={pending} />
      </GameHead>
      <PlayBoard
        photo={photo}
        placed={placed}
        onPlace={pending ? null : setPlaced}
        onSend={() => send(placed)}
        pending={pending}
        error={error}
      />
    </>
  );
}

