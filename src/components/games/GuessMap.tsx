'use client';

import { LocateFixed, Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, type PointerEvent, useRef, useState, type WheelEvent } from 'react';
import { FRANCE } from '@/lib/map/departments';
import { type Frame, frameOf, INSET_FRAMES, METRO_FRAME, project, unproject } from '@/lib/map/projection';
import styles from './GuessMap.module.css';

export interface Point {
  lat: number;
  lon: number;
}

export interface Mark {
  guess?: Point;
  answer?: Point;
}

const PAD = 4;
const FULL = { x: -PAD, y: -PAD, w: METRO_FRAME.width + 2 * PAD, h: METRO_FRAME.height + 2 * PAD };
const MIN_WIDTH = FULL.w / 16;
// A pointer that moved less than this (in screen pixels) taps: it places the guess
const TAP_SLOP = 8;

type View = typeof FULL;

function clampView(view: View): View {
  const w = Math.min(Math.max(view.w, MIN_WIDTH), FULL.w);
  const h = (w * FULL.h) / FULL.w;
  // The view's centre stays over the map
  const cx = Math.min(Math.max(view.x + view.w / 2, FULL.x), FULL.x + FULL.w);
  const cy = Math.min(Math.max(view.y + view.h / 2, FULL.y), FULL.y + FULL.h);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** The view around a guess and its monument, when both are on the mainland: what a result shows first. */
function viewAround(mark: Mark | undefined): View {
  const points = [mark?.guess, mark?.answer].filter((point): point is Point => Boolean(point));
  if (points.length === 0 || points.some((point) => frameOf(point.lat, point.lon).id !== METRO_FRAME.id)) return FULL;
  const xy = points.map((point) => project(METRO_FRAME, point.lat, point.lon));
  const xs = xy.map((p) => p.x);
  const ys = xy.map((p) => p.y);
  const margin = FULL.w / 10;
  const w = Math.max(Math.max(...xs) - Math.min(...xs), ((Math.max(...ys) - Math.min(...ys)) * FULL.w) / FULL.h) + 2 * margin;
  const width = Math.min(Math.max(w, FULL.w / 4), FULL.w);
  const height = (width * FULL.h) / FULL.w;
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  return clampView({ x: cx - width / 2, y: cy - height / 2, w: width, h: height });
}

function zoomAt(view: View, factor: number, at: { x: number; y: number }): View {
  const w = Math.min(Math.max(view.w / factor, MIN_WIDTH), FULL.w);
  const ratio = w / view.w;
  return clampView({ x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio, w, h: view.h * ratio });
}

/** The marks drawn in one frame: the guess, the monument and the line between them when both are in it. */
function FrameMarks({ frame, marks, pending, unit }: { frame: Frame; marks: Mark[]; pending: Point | null; unit: number }) {
  const inFrame = (point?: Point) => (point && frameOf(point.lat, point.lon).id === frame.id ? project(frame, point.lat, point.lon) : null);
  const placed = inFrame(pending ?? undefined);
  return (
    <g className={styles.marks}>
      {marks.map((mark, index) => {
        const guess = inFrame(mark.guess);
        const answer = inFrame(mark.answer);
        return (
          <g key={index}>
            {guess && answer && (
              <line x1={guess.x} y1={guess.y} x2={answer.x} y2={answer.y} className={styles.line} strokeWidth={2 * unit} strokeDasharray={`${5 * unit} ${4 * unit}`} />
            )}
            {guess && <circle cx={guess.x} cy={guess.y} r={6 * unit} className={styles.guess} strokeWidth={2 * unit} />}
            {answer && (
              <g transform={`translate(${answer.x} ${answer.y}) scale(${unit})`}>
                <path d="M0 0 L-7 -14 A8 8 0 1 1 7 -14 Z" className={styles.answer} strokeWidth={2} />
                <circle cx={0} cy={-17} r={3} className={styles.answerDot} />
              </g>
            )}
          </g>
        );
      })}
      {placed && <circle cx={placed.x} cy={placed.y} r={7 * unit} className={styles.placed} strokeWidth={2.5 * unit} />}
    </g>
  );
}

/**
 * The map of France where a guess is placed (decided on 2026-12-08, "Où
 * est-ce ?"): the departments' outlines, no names; a tap places the point,
 * a drag moves the map, a pinch, the wheel or the buttons zoom. The five
 * overseas departments are insets of their own. From the keyboard, the arrows
 * move the map, + and - zoom, and Enter places the point at its centre.
 */
export function GuessMap({
  marks,
  pending,
  onPlace,
  compact,
  focus,
}: {
  marks: Mark[];
  /** The point placed and not sent yet. */
  pending: Point | null;
  /** Null once the guess is sent: the map only shows. */
  onPlace: ((point: Point) => void) | null;
  /**
   * During a game on a phone, the overseas insets a thin row and the map the
   * height left: under the photo to place (play) or under a result (result).
   */
  compact?: 'play' | 'result';
  /** A guess and its monument the map first shows close up. */
  focus?: Mark;
}) {
  const t = useTranslations('Games.geo');
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>(() => viewAround(focus));
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: 0, pinch: 0 });

  const toSvg = (clientX: number, clientY: number) => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };
  // On a phone the map may be wider or taller than France: the drawing fits
  // within it (the SVG's default "meet"), so its scale is the smaller one
  const unitsPerPixel = () => {
    const box = svg.current?.getBoundingClientRect();
    return box?.width && box.height ? Math.max(view.w / box.width, view.h / box.height) : view.w / FULL.w;
  };

  const placeAt = (x: number, y: number) => {
    if (!onPlace) return;
    const { lat, lon } = unproject(METRO_FRAME, x, y);
    onPlace({ lat, lon });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) gesture.current = { moved: 0, pinch: 0 };
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current.pinch = Math.hypot(a.x - b.x, a.y - b.y);
      gesture.current.moved = Infinity;
    }
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const last = pointers.current.get(event.pointerId);
    if (!last) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, now);
    if (pointers.current.size === 1) {
      const dx = now.x - last.x;
      const dy = now.y - last.y;
      gesture.current.moved += Math.hypot(dx, dy);
      if (gesture.current.moved < TAP_SLOP) return;
      const scale = unitsPerPixel();
      setView((v) => clampView({ ...v, x: v.x - dx * scale, y: v.y - dy * scale }));
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const centre = toSvg((a.x + b.x) / 2, (a.y + b.y) / 2);
      if (gesture.current.pinch > 0 && centre) {
        const factor = distance / gesture.current.pinch;
        setView((v) => zoomAt(v, factor, centre));
      }
      gesture.current.pinch = distance;
    }
  };

  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const tapped = pointers.current.size === 1 && gesture.current.moved < TAP_SLOP;
    pointers.current.delete(event.pointerId);
    if (tapped && event.type === 'pointerup') {
      const point = toSvg(event.clientX, event.clientY);
      if (point) placeAt(point.x, point.y);
    }
  };

  const onWheel = (event: WheelEvent<SVGSVGElement>) => {
    const at = toSvg(event.clientX, event.clientY);
    if (at) setView((v) => zoomAt(v, event.deltaY < 0 ? 1.25 : 0.8, at));
  };

  const centre = () => ({ x: view.x + view.w / 2, y: view.y + view.h / 2 });
  const zoom = (factor: number) => setView((v) => zoomAt(v, factor, { x: v.x + v.w / 2, y: v.y + v.h / 2 }));

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const step = view.w / 8;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) {
      const [dx, dy] = moves[event.key];
      setView((v) => clampView({ ...v, x: v.x + dx, y: v.y + dy }));
    } else if (event.key === '+' || event.key === '=') {
      zoom(1.5);
    } else if (event.key === '-') {
      zoom(1 / 1.5);
    } else if (event.key === 'Enter' || event.key === ' ') {
      const { x, y } = centre();
      placeAt(x, y);
    } else {
      return;
    }
    event.preventDefault();
  };

  const unit = view.w / FULL.w;
  const { x: cx, y: cy } = centre();

  return (
    <div className={styles.wrap} data-active={onPlace ? true : undefined} data-compact={compact}>
      <div className={styles.metro}>
        <svg
          ref={svg}
          className={styles.svg}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          role="application"
          aria-label={onPlace ? t('mapLabel') : t('mapResultLabel')}
          aria-roledescription={t('mapRole')}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          onKeyDown={onKeyDown}
        >
          {FRANCE.metro.departments.map((department) => (
            <path key={department.code} d={department.d} className={styles.department} strokeWidth={1} />
          ))}
          <FrameMarks frame={METRO_FRAME} marks={marks} pending={pending} unit={unit} />
          {onPlace && (
            <g className={styles.crosshair} aria-hidden="true">
              <line x1={cx - 8 * unit} y1={cy} x2={cx + 8 * unit} y2={cy} strokeWidth={1.5 * unit} />
              <line x1={cx} y1={cy - 8 * unit} x2={cx} y2={cy + 8 * unit} strokeWidth={1.5 * unit} />
            </g>
          )}
        </svg>
        <div className={styles.controls}>
          <button type="button" className={styles.control} onClick={() => zoom(1.5)} aria-label={t('zoomIn')}>
            <Plus aria-hidden />
          </button>
          <button type="button" className={styles.control} onClick={() => zoom(1 / 1.5)} aria-label={t('zoomOut')}>
            <Minus aria-hidden />
          </button>
          <button type="button" className={styles.control} onClick={() => setView(FULL)} aria-label={t('zoomReset')}>
            <LocateFixed aria-hidden />
          </button>
        </div>
      </div>

      <ul className={styles.insets} aria-label={t('overseas')}>
        {INSET_FRAMES.map((frame) => {
          const inset = FRANCE.overseas.find((entry) => entry.code === frame.id)!;
          const place = (event: PointerEvent<SVGSVGElement>) => {
            if (!onPlace) return;
            const matrix = event.currentTarget.getScreenCTM();
            if (!matrix) return;
            const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
            onPlace(unproject(frame, point.x, point.y));
          };
          const placeCentre = (event: KeyboardEvent<SVGSVGElement>) => {
            if (!onPlace || (event.key !== 'Enter' && event.key !== ' ')) return;
            event.preventDefault();
            onPlace(unproject(frame, frame.width / 2, frame.height / 2));
          };
          return (
            <li key={frame.id}>
              <svg
                viewBox={`-3 -3 ${frame.width + 6} ${frame.height + 6}`}
                className={styles.inset}
                role={onPlace ? 'button' : 'img'}
                tabIndex={onPlace ? 0 : undefined}
                aria-label={onPlace ? t('placeIn', { name: inset.name }) : inset.name}
                onPointerUp={place}
                onKeyDown={placeCentre}
              >
                <path d={inset.d} className={styles.department} strokeWidth={0.8} />
                <FrameMarks frame={frame} marks={marks} pending={pending} unit={0.6} />
              </svg>
              <span className={styles.insetName}>{inset.name.replace(/^La /, '')}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
