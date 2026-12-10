'use client';

import { ArrowRight, Brain, Check, Coins, Hourglass, RotateCw, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { displayName } from '@/components/card/card-format';
import { RarityBadge } from '@/components/rarity/Rarity';
import { Button, ButtonLink } from '@/components/ui/Button';
import { playEffect } from '@/lib/effects';
import type { GameErrorCode } from '@/lib/game/game-error';
import {
  guessPracticeRiddleAction,
  guessRiddleAction,
  newPracticeRiddleAction,
  startRiddleAction,
} from '@/lib/game/minigame-actions';
import { lastStep, RIDDLE_CHOICES } from '@/lib/game/riddle';
import type { RiddleAnswer, RiddleChoice, RiddleView } from '@/lib/game/riddles';
import { GameHead, GameLobby } from './GameFrame';
import { RoundTimer } from './RoundTimer';
import styles from './Riddle.module.css';

type Message = { tone: 'success' | 'miss' | 'danger'; text: string } | null;

function useErrorText() {
  const t = useTranslations('Games');
  const tGame = useTranslations('Game');
  return (error: GameErrorCode | 'server') => (error === 'server' ? t('serverError') : tGame(`errors.${error}`));
}

/** The detail in its arched window, with its step; nothing while no step runs. */
function Detail({ photo, step, answer }: { photo: string | null; step: number; answer: RiddleAnswer | null }) {
  const t = useTranslations('Games');
  return (
    <div className={styles.slot}>
      <figure className={styles.frame} data-solved={answer ? true : undefined}>
        {photo ? (
          <>
            {/* The server cuts the detail: the address names no monument */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img key={photo} src={photo} alt={answer ? displayName(answer.name) : t('riddle.detailAlt', { step: step + 1 })} />
            {!answer && <figcaption className={styles.zoom}>{t('riddle.zoom', { step: step + 1, steps: lastStep + 1 })}</figcaption>}
          </>
        ) : (
          <span className={styles.veiled}>
            <Hourglass aria-hidden />
          </span>
        )}
      </figure>
    </div>
  );
}

/** The four names, two by two: struck out once wrong, in moss once right, the one sent pulsing. */
function Choices({
  choices,
  wrong,
  right,
  sending,
  disabled,
  onChoose,
}: {
  choices: RiddleChoice[];
  wrong: number[];
  right: number | null;
  sending: number | null;
  disabled: boolean;
  onChoose: (id: number) => void;
}) {
  const t = useTranslations('Games');
  return (
    <ul className={styles.choices}>
      {choices.map((choice) => {
        const isWrong = wrong.includes(choice.id);
        const isRight = right === choice.id;
        return (
          <li key={choice.id}>
            <button
              type="button"
              className={styles.choice}
              data-state={isRight ? 'right' : isWrong ? 'wrong' : sending === choice.id ? 'sending' : undefined}
              disabled={disabled || isWrong || right !== null}
              onClick={() => onChoose(choice.id)}
            >
              <span>{displayName(choice.name)}</span>
              {isRight && <Check aria-label={t('riddle.right')} />}
              {isWrong && <X aria-label={t('riddle.wrong')} />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Flash({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <p className={styles.message} data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
      {message.text}
    </p>
  );
}

/** The monument once the riddle is over: its name, its card, its photo's credit. */
function Answer({ answer, cardHref }: { answer: RiddleAnswer; cardHref: string }) {
  const t = useTranslations('Games');
  return (
    <div className={styles.answer}>
      <div className={styles.answerHead}>
        <RarityBadge rarity={answer.rarity} tilted={false} />
        <strong>{displayName(answer.name)}</strong>
      </div>
      <Link href={cardHref} className={styles.cardLink}>
        {t('seeCard')}
      </Link>
      <p className={styles.credit}>
        {t('photoCredit', { author: answer.author ?? t('unknownAuthor'), license: answer.license ?? '' })}{' '}
        {answer.commonsUrl && (
          <a href={answer.commonsUrl} target="_blank" rel="noopener noreferrer">
            {t('commons')}
          </a>
        )}
      </p>
    </div>
  );
}

/** The stake of the next answer, as a coin sticker. */
function Stake({ coins }: { coins: number }) {
  const t = useTranslations('Games');
  return (
    <span className={styles.stake} aria-label={t('riddle.stake', { coins })}>
      <Coins aria-hidden />
      {coins}
    </span>
  );
}

const photoUrl = (base: string, params: Record<string, string | number>) =>
  `${base}?${new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]))}`;

/**
 * The day's riddle (decided on 2026-12-08; its clock on 2026-12-09): the
 * screen before it, then each step against the clock, then the monument. Every
 * move goes to the server, then the page is drawn again with its state.
 */
export function DailyRiddle({
  collection,
  view,
  photoBase,
  cardBase,
  backHref,
  practiceHref,
  coinsByTry,
}: {
  collection: string;
  view: RiddleView;
  photoBase: string;
  cardBase: string;
  backHref: string;
  practiceHref: string;
  coinsByTry: [number, number, number];
}) {
  const t = useTranslations('Games');
  const errorText = useErrorText();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sending, setSending] = useState<number | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const { day, status, answer } = view;
  const wrong = view.guesses.filter((id) => id !== answer?.id);
  const over = status === 'solved' || status === 'lost';

  const start = () =>
    startTransition(async () => {
      const result = await startRiddleAction({ collection, day });
      if (!result.ok) return setMessage({ tone: 'danger', text: errorText(result.error) });
      setMessage(null);
      router.refresh();
    });

  const send = (cardId: number | null) =>
    startTransition(async () => {
      setSending(cardId);
      const result = await guessRiddleAction({ collection, day, cardId });
      setSending(null);
      if (!result.ok) return setMessage({ tone: 'danger', text: errorText(result.error) });
      if (result.outcome === 'right') {
        playEffect('right');
        setMessage({ tone: 'success', text: result.coins > 0 ? t('riddle.solvedCoins', { coins: result.coins }) : t('riddle.solved') });
      } else if (result.outcome === 'wrong') {
        playEffect('wrong');
        setMessage({ tone: 'miss', text: result.finished ? t('riddle.lost') : t('riddle.missed') });
      } else if (result.outcome === 'timeout') {
        playEffect('timeout');
        setMessage({ tone: 'miss', text: result.finished ? t('riddle.lost') : t('riddle.timeUp') });
      }
      router.refresh();
    });

  const head = (playing: boolean) => (
    <GameHead title={t('riddle.title')} backHref={backHref} playing={playing}>
      {playing && (
        <>
          <Stake coins={view.nextCoins} />
          <RoundTimer
            key={`${view.step}:${view.guesses.length}:${view.timeouts}`}
            remainingMs={view.remainingMs} seconds={view.seconds} onExpire={() => send(null)} stopped={pending} />
        </>
      )}
    </GameHead>
  );

  if (status === 'ready') {
    return (
      <>
        {head(false)}
        <GameLobby
          icon={<Brain />}
          lead={t('riddle.lead')}
          rules={[
            t('riddle.ruleChoices', { choices: RIDDLE_CHOICES }),
            t('riddle.ruleClock', { seconds: view.seconds }),
            t('riddle.ruleCoins', { first: coinsByTry[0], second: coinsByTry[1], third: coinsByTry[2] }),
          ]}
          start={t('start')}
          onStart={start}
          pending={pending}
          error={message?.tone === 'danger' ? message.text : null}
        >
          <Link href={practiceHref} className={styles.practiceLink}>
            {t('practice.tryFirst')}
          </Link>
        </GameLobby>
      </>
    );
  }

  if (status === 'paused') {
    return (
      <>
        {head(false)}
        <div className={styles.paused} role="status">
          <Hourglass aria-hidden />
          <p>
            <strong>{t('riddle.pausedTitle')}</strong>
            <br />
            {t('riddle.pausedText', { step: view.step + 1, steps: lastStep + 1, coins: view.nextCoins })}
          </p>
        </div>
        <Flash message={message} />
        <Button variant="primary" size="large" block icon={<ArrowRight aria-hidden />} onClick={start} disabled={pending}>
          {t('continue')}
        </Button>
      </>
    );
  }

  if (over && answer) {
    return (
      <>
        {head(false)}
        <div className={styles.board} data-fit data-over>
          <div className={styles.result} data-tone={status === 'solved' ? 'won' : 'lost'} role="status">
            {status === 'solved' ? (
              <>
                <p className={styles.resultTitle}>{t('riddle.foundIn', { tries: wrong.length + view.timeouts + 1 })}</p>
                {view.coins > 0 && <p className={styles.resultCoins}>+{t('coins', { coins: view.coins })}</p>}
              </>
            ) : (
              <p className={styles.resultTitle}>{t('riddle.lostTitle')}</p>
            )}
            <p className={styles.resultNext}>{t('riddle.comeBack')}</p>
          </div>
          <Detail photo={photoUrl(photoBase, { day, step: lastStep })} step={lastStep} answer={answer} />
          <Answer answer={answer} cardHref={`${cardBase}/${answer.slug}`} />
          <Choices choices={view.choices} wrong={wrong} right={answer.id} sending={null} disabled onChoose={() => {}} />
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

  return (
    <>
      {head(true)}
      <div className={styles.board} data-fit>
        <Detail photo={photoUrl(photoBase, { day, step: view.step })} step={view.step} answer={null} />
        <Flash message={message} />
        <Choices choices={view.choices} wrong={wrong} right={null} sending={sending} disabled={pending} onChoose={send} />
      </div>
    </>
  );
}

/**
 * Practice riddles, one after the other, against the same clock: nothing is
 * kept, nothing is paid, so the page keeps the clock. A step run out of time
 * widens the detail like a wrong answer; the fourth loss shows the monument.
 */
export function PracticeRiddle({
  collection,
  first,
  seconds,
  photoBase,
  cardBase,
  backHref,
}: {
  collection: string;
  first: { token: string; choices: RiddleChoice[] };
  seconds: number;
  photoBase: string;
  cardBase: string;
  backHref: string;
}) {
  const t = useTranslations('Games');
  const errorText = useErrorText();
  const [round, setRound] = useState(first);
  const [wrong, setWrong] = useState<number[]>([]);
  const [timeouts, setTimeouts] = useState(0);
  const [answer, setAnswer] = useState<{ card: RiddleAnswer; found: boolean } | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [score, setScore] = useState({ solved: 0, firstTry: 0 });
  const [sending, setSending] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const losses = wrong.length + timeouts;
  const step = answer ? lastStep : Math.min(losses, lastStep);

  const fail = (error: GameErrorCode | 'server') => setMessage({ tone: 'danger', text: errorText(error) });

  const reveal = () =>
    startTransition(async () => {
      const result = await guessPracticeRiddleAction({ collection, token: round.token, cardId: null });
      if (!result.ok) return fail(result.error);
      if (result.answer) setAnswer({ card: result.answer, found: false });
    });

  const choose = (cardId: number) =>
    startTransition(async () => {
      setSending(cardId);
      const result = await guessPracticeRiddleAction({ collection, token: round.token, cardId });
      setSending(null);
      if (!result.ok) return fail(result.error);
      if (result.correct && result.answer) {
        playEffect('right');
        setAnswer({ card: result.answer, found: true });
        setScore((s) => ({ solved: s.solved + 1, firstTry: s.firstTry + (losses === 0 ? 1 : 0) }));
        setMessage({ tone: 'success', text: t('riddle.solved') });
        return;
      }
      playEffect('wrong');
      setWrong((list) => [...list, cardId]);
      if (losses + 1 >= RIDDLE_CHOICES) {
        setMessage({ tone: 'miss', text: t('riddle.lost') });
        reveal();
      } else {
        setMessage({ tone: 'miss', text: t('riddle.missed') });
      }
    });

  const timeUp = () => {
    playEffect('timeout');
    setTimeouts((n) => n + 1);
    if (losses + 1 >= RIDDLE_CHOICES) {
      setMessage({ tone: 'miss', text: t('riddle.lost') });
      reveal();
    } else {
      setMessage({ tone: 'miss', text: t('riddle.timeUp') });
    }
  };

  const next = () =>
    startTransition(async () => {
      const result = await newPracticeRiddleAction({ collection });
      if (!result.ok) return fail(result.error);
      setRound({ token: result.token, choices: result.choices });
      setWrong([]);
      setTimeouts(0);
      setAnswer(null);
      setMessage(null);
    });

  const playing = !answer && losses < RIDDLE_CHOICES;
  return (
    <>
      <GameHead title={t('practice.riddleTitle')} backHref={backHref} playing={playing}>
        {playing && (
          <>
            <span className={styles.practiceScore}>{t('practice.short', { solved: score.solved })}</span>
            <RoundTimer key={`${round.token}:${losses}`} remainingMs={seconds * 1000} seconds={seconds} onExpire={timeUp} stopped={pending} />
          </>
        )}
      </GameHead>
      {!playing && <p className={styles.practiceTally}>{t('practice.score', score)}</p>}
      <div className={styles.board} data-fit data-over={playing ? undefined : true}>
        <Detail photo={photoUrl(photoBase, { t: round.token, step })} step={step} answer={answer?.card ?? null} />
        <Flash message={message} />
        {answer && <Answer answer={answer.card} cardHref={`${cardBase}/${answer.card.slug}`} />}
        <Choices
          choices={round.choices}
          wrong={wrong}
          right={answer?.card.id ?? null}
          sending={sending}
          disabled={pending || !playing}
          onChoose={choose}
        />
        {!playing && (
          <Button variant="primary" size="large" icon={<RotateCw aria-hidden />} onClick={next} disabled={pending} block>
            {t('practice.next')}
          </Button>
        )}
      </div>
    </>
  );
}
