'use client';

import { Check, RotateCw, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { displayName } from '@/components/card/card-format';
import { RarityBadge } from '@/components/rarity/Rarity';
import { Button } from '@/components/ui/Button';
import {
  guessPracticeRiddleAction,
  guessRiddleAction,
  newPracticeRiddleAction,
} from '@/lib/game/minigame-actions';
import { lastStep } from '@/lib/game/riddle';
import type { RiddleAnswer, RiddleChoice } from '@/lib/game/riddles';
import styles from './Riddle.module.css';

type Message = { tone: 'success' | 'miss' | 'danger'; text: string } | null;

/**
 * "Quel est ce monument ?": the detail of the photo, wider with each wrong
 * answer, and the four names; once solved, the whole photo, the monument and
 * its photo's credit.
 */
function RiddleBoard({
  photo,
  step,
  choices,
  wrong,
  answer,
  pending,
  message,
  onChoose,
  cardHref,
}: {
  photo: string;
  step: number;
  choices: RiddleChoice[];
  wrong: number[];
  answer: RiddleAnswer | null;
  pending: boolean;
  message: Message;
  onChoose: (id: number) => void;
  cardHref: string | null;
}) {
  const t = useTranslations('Games');
  const solved = answer !== null;
  return (
    <div className={styles.board}>
      <figure className={styles.frame} data-solved={solved || undefined}>
        {/* The server cuts the detail: the address names no monument */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={photo} src={photo} alt={solved ? displayName(answer.name) : t('riddle.detailAlt', { step: step + 1 })} />
        {!solved && <figcaption className={styles.zoom}>{t('riddle.zoom', { step: step + 1, steps: lastStep + 1 })}</figcaption>}
      </figure>

      {message && (
        <p className={styles.message} data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}

      <ul className={styles.choices}>
        {choices.map((choice) => {
          const isWrong = wrong.includes(choice.id);
          const isRight = answer?.id === choice.id;
          return (
            <li key={choice.id}>
              <button
                type="button"
                className={styles.choice}
                data-state={isRight ? 'right' : isWrong ? 'wrong' : undefined}
                disabled={pending || solved || isWrong}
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

      {answer && (
        <div className={styles.answer}>
          <div className={styles.answerHead}>
            <RarityBadge rarity={answer.rarity} tilted={false} />
            <strong>{displayName(answer.name)}</strong>
          </div>
          {cardHref && (
            <Link href={cardHref} className={styles.cardLink}>
              {t('seeCard')}
            </Link>
          )}
          <p className={styles.credit}>
            {t('photoCredit', { author: answer.author ?? t('unknownAuthor'), license: answer.license ?? '' })}{' '}
            {answer.commonsUrl && (
              <a href={answer.commonsUrl} target="_blank" rel="noopener noreferrer">
                {t('commons')}
              </a>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

const photoUrl = (base: string, params: Record<string, string | number>) =>
  `${base}?${new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]))}`;

/** The day's riddle: each answer goes to the server, then the page is drawn again with the new detail. */
export function DailyRiddle({
  collection,
  day,
  choices,
  guesses,
  solved,
  step,
  coins,
  nextCoins,
  answer,
  photoBase,
  cardBase,
}: {
  collection: string;
  day: string;
  choices: RiddleChoice[];
  guesses: number[];
  solved: boolean;
  step: number;
  coins: number;
  nextCoins: number;
  answer: RiddleAnswer | null;
  photoBase: string;
  cardBase: string;
}) {
  const t = useTranslations('Games');
  const tGame = useTranslations('Game');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<Message>(null);
  const wrong = guesses.filter((id) => id !== answer?.id);

  const choose = (cardId: number) =>
    startTransition(async () => {
      const result = await guessRiddleAction({ collection, day, cardId });
      if (!result.ok) {
        setMessage({ tone: 'danger', text: result.error === 'server' ? t('serverError') : tGame(`errors.${result.error}`) });
        return;
      }
      setMessage(
        result.correct
          ? { tone: 'success', text: result.coins > 0 ? t('riddle.solvedCoins', { coins: result.coins }) : t('riddle.solved') }
          : { tone: 'miss', text: t('riddle.missed') },
      );
      router.refresh();
    });

  return (
    <>
      {!solved && <p className={styles.stake}>{t('riddle.stake', { coins: nextCoins })}</p>}
      {solved && !message && (
        <p className={styles.message} data-tone="success">
          {coins > 0 ? t('riddle.doneCoins', { coins, tries: guesses.length }) : t('riddle.done', { tries: guesses.length })}
        </p>
      )}
      <RiddleBoard
        photo={photoUrl(photoBase, { day, step })}
        step={step}
        choices={choices}
        wrong={wrong}
        answer={answer}
        pending={pending}
        message={message}
        onChoose={choose}
        cardHref={answer ? `${cardBase}/${answer.slug}` : null}
      />
    </>
  );
}

/** Practice riddles, one after the other: nothing is kept, nothing is paid. */
export function PracticeRiddle({
  collection,
  first,
  photoBase,
  cardBase,
}: {
  collection: string;
  first: { token: string; choices: RiddleChoice[] };
  photoBase: string;
  cardBase: string;
}) {
  const t = useTranslations('Games');
  const tGame = useTranslations('Game');
  const [round, setRound] = useState(first);
  const [wrong, setWrong] = useState<number[]>([]);
  const [answer, setAnswer] = useState<RiddleAnswer | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [score, setScore] = useState({ solved: 0, firstTry: 0 });
  const [pending, startTransition] = useTransition();
  const step = answer ? lastStep : Math.min(wrong.length, lastStep);

  const fail = (error: string) =>
    setMessage({ tone: 'danger', text: error === 'server' ? t('serverError') : tGame(`errors.${error as 'practiceExpired'}`) });

  const choose = (cardId: number) =>
    startTransition(async () => {
      const result = await guessPracticeRiddleAction({ collection, token: round.token, cardId });
      if (!result.ok) return fail(result.error);
      if (result.correct) {
        setAnswer(result.answer);
        setScore((s) => ({ solved: s.solved + 1, firstTry: s.firstTry + (wrong.length === 0 ? 1 : 0) }));
        setMessage({ tone: 'success', text: t('riddle.solved') });
      } else {
        setWrong((list) => [...list, cardId]);
        setMessage({ tone: 'miss', text: t('riddle.missed') });
      }
    });

  const next = () =>
    startTransition(async () => {
      const result = await newPracticeRiddleAction({ collection });
      if (!result.ok) return fail(result.error);
      setRound({ token: result.token, choices: result.choices });
      setWrong([]);
      setAnswer(null);
      setMessage(null);
    });

  return (
    <>
      <p className={styles.stake}>{t('practice.score', score)}</p>
      <RiddleBoard
        photo={photoUrl(photoBase, { t: round.token, step })}
        step={step}
        choices={round.choices}
        wrong={wrong}
        answer={answer}
        pending={pending}
        message={message}
        onChoose={choose}
        cardHref={answer ? `${cardBase}/${answer.slug}` : null}
      />
      {answer && (
        <Button variant="primary" icon={<RotateCw aria-hidden />} onClick={next} disabled={pending} block>
          {t('practice.next')}
        </Button>
      )}
    </>
  );
}
