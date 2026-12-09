'use client';

import { Timer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useEffectEvent, useState } from 'react';
import { playEffect } from '@/lib/effects';
import styles from './RoundTimer.module.css';

/** Under this many seconds the clock turns copper, then red under the last ticks. */
const URGENT_SECONDS = 10;
const TICK_SECONDS = 5;

/**
 * The time left on a step of a mini-game (decided on 2026-12-09): a bar that
 * empties and the seconds, ticking over the last five. The server decides when
 * the time ran out: the page only shows it, from the milliseconds the server
 * gave, and calls onExpire at zero. A new remainingMs (the page drawn again)
 * sets the clock again.
 */
export function RoundTimer({
  remainingMs,
  seconds,
  onExpire,
  stopped = false,
}: {
  remainingMs: number;
  seconds: number;
  onExpire: () => void;
  /** The answer is on its way: the clock stops where it is. */
  stopped?: boolean;
}) {
  const t = useTranslations('Games');
  const [left, setLeft] = useState(remainingMs);
  const expire = useEffectEvent(onExpire);

  useEffect(() => {
    if (stopped) return;
    const deadline = performance.now() + remainingMs;
    let shown = Math.ceil(remainingMs / 1000);
    let id = 0;
    const tick = () => {
      const ms = Math.max(0, deadline - performance.now());
      setLeft(ms);
      const second = Math.ceil(ms / 1000);
      if (second !== shown) {
        shown = second;
        if (second > 0 && second <= TICK_SECONDS) playEffect('tick');
      }
      if (ms <= 0) {
        window.clearInterval(id);
        expire();
      }
    };
    id = window.setInterval(tick, 100);
    tick();
    return () => window.clearInterval(id);
  }, [remainingMs, stopped]);

  const secondsLeft = Math.ceil(left / 1000);
  const share = Math.min(1, left / (seconds * 1000));
  const level = secondsLeft <= TICK_SECONDS ? 'critical' : secondsLeft <= URGENT_SECONDS ? 'urgent' : undefined;
  return (
    <div className={styles.timer} data-level={level} role="timer" aria-label={t('timeLeft', { seconds: secondsLeft })}>
      <Timer aria-hidden className={styles.icon} />
      <span className={styles.track} aria-hidden="true">
        <span className={styles.fill} style={{ transform: `scaleX(${share})` }} />
      </span>
      <span className={styles.seconds} aria-hidden="true">
        {secondsLeft}
      </span>
    </div>
  );
}
