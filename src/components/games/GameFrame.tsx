'use client';

import { ArrowLeft, Expand, Play, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactNode, useCallback, useEffect, useId, useRef } from 'react';
import { Button } from '@/components/ui/Button';
import styles from './GameFrame.module.css';

// What both mini-games share (decided on 2026-12-09, for the phone first):
// the head, which shrinks to a bar of play while a step's clock runs; the
// screen before the game; and the photo shown full screen.

/**
 * The page's head. While a step runs, or its result shows (`playing`), a
 * bar: back, what the step is, the clock or the points; the title stays for
 * screen readers. The tab bar steps aside
 * meanwhile, so that the photo, the answers and the clock fit one screen.
 */
export function GameHead({
  title,
  backHref,
  playing = false,
  immersive = playing,
  children,
}: {
  title: string;
  backHref: string;
  playing?: boolean;
  /** Between two steps of a game: the tab bar stays aside, the head keeps its title. */
  immersive?: boolean;
  /** The bar's middle and end: the step, the stake, the clock. */
  children?: ReactNode;
}) {
  const t = useTranslations('Games');
  return (
    <header className={styles.head} data-playing={playing || undefined} data-hide-tab-bar={immersive || undefined}>
      <Link href={backHref} className={styles.back} aria-label={t('back')}>
        <ArrowLeft aria-hidden />
      </Link>
      <h1 className={playing ? 'sr-only' : styles.title}>{title}</h1>
      {children && <div className={styles.status}>{children}</div>}
    </header>
  );
}

/** The screen before a game: its emblem, how it goes, what it pays, and the button that starts the clock. */
export function GameLobby({
  icon,
  lead,
  rules,
  start,
  onStart,
  pending,
  error,
  children,
}: {
  icon: ReactNode;
  lead: string;
  rules: string[];
  start: string;
  onStart: () => void;
  pending: boolean;
  error: string | null;
  children?: ReactNode;
}) {
  return (
    <section className={styles.lobby}>
      <span className={styles.emblem} aria-hidden="true">
        {icon}
      </span>
      <p className={styles.lead}>{lead}</p>
      <ul className={styles.rules}>
        {rules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <Button variant="primary" size="large" block icon={<Play aria-hidden />} onClick={onStart} disabled={pending}>
        {start}
      </Button>
      {children}
    </section>
  );
}

// The history entry an open photo adds, so that Back closes it rather than leave the game
const MARK = 'worldupPhoto';

/**
 * A photo to look at closely: a tap shows it whole, full screen, over the
 * game (its clock runs on); a tap, the close button, Escape or Back closes it.
 */
export function ZoomablePhoto({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const t = useTranslations('Games');
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const marked = useCallback(() => window.history.state?.[MARK] === id, [id]);

  const open = () => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    window.history.pushState({ ...window.history.state, [MARK]: id }, '');
  };
  const close = () => {
    if (!dialog.current?.open) return;
    if (marked()) window.history.back();
    else dialog.current.close();
  };

  useEffect(() => {
    const onPopState = () => {
      if (!marked()) dialog.current?.close();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [marked]);

  return (
    <>
      <button type="button" className={`${styles.photo} ${className ?? ''}`} onClick={open} aria-label={t('enlarge', { alt })}>
        {/* The address names no monument: the route serves the photo */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={src} src={src} alt={alt} />
        <span className={styles.expand} aria-hidden="true">
          <Expand />
        </span>
      </button>
      <dialog
        ref={dialog}
        className={styles.zoom}
        aria-label={alt}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        onClick={close}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} />
        <button type="button" className={styles.zoomClose} aria-label={t('closePhoto')}>
          <X aria-hidden />
        </button>
      </dialog>
    </>
  );
}
