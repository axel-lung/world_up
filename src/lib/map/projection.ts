import { FRANCE } from './departments';

// The projection of scripts/build_france_map.py, both ways: equirectangular,
// longitudes shortened by the cosine of the middle latitude. The drawing's
// units are those of the department paths: metropolitan France 600 wide, an
// overseas inset 100. The script's bounds are the departments' boxes put
// together (rounded to a thousandth of a degree, some 100 m).

export type Bounds = readonly [west: number, south: number, east: number, north: number];

export interface Frame {
  /** "metro", or an overseas department's code. */
  id: string;
  width: number;
  height: number;
  bounds: Bounds;
}

function frame(id: string, width: number, height: number, bounds: Bounds): Frame {
  return { id, width, height, bounds };
}

const metroBounds = FRANCE.metro.departments.reduce<[number, number, number, number]>(
  ([w, s, e, n], { bbox }) => [Math.min(w, bbox[0]), Math.min(s, bbox[1]), Math.max(e, bbox[2]), Math.max(n, bbox[3])],
  [Infinity, Infinity, -Infinity, -Infinity],
);

export const METRO_FRAME = frame('metro', FRANCE.metro.width, FRANCE.metro.height, metroBounds);

export const INSET_FRAMES: Frame[] = FRANCE.overseas.map((inset) => frame(inset.code, inset.width, inset.height, inset.bbox));

const scaleOf = ({ width, bounds: [west, south, east, north] }: Frame) => {
  const k = Math.cos((((south + north) / 2) * Math.PI) / 180);
  return { k, scale: width / ((east - west) * k) };
};

/** A point's place in the frame's drawing. */
export function project(f: Frame, lat: number, lon: number): { x: number; y: number } {
  const { k, scale } = scaleOf(f);
  return { x: (lon - f.bounds[0]) * k * scale, y: (f.bounds[3] - lat) * scale };
}

/** The point at a place of the frame's drawing. */
export function unproject(f: Frame, x: number, y: number): { lat: number; lon: number } {
  const { k, scale } = scaleOf(f);
  return { lat: f.bounds[3] - y / scale, lon: f.bounds[0] + x / (k * scale) };
}

/** The frame a point is drawn in: its inset when it lies in one's box (a margin around it), else the metropolitan map. */
export function frameOf(lat: number, lon: number): Frame {
  const margin = 0.5;
  return (
    INSET_FRAMES.find(
      ({ bounds: [w, s, e, n] }) => lat >= s - margin && lat <= n + margin && lon >= w - margin && lon <= e + margin,
    ) ?? METRO_FRAME
  );
}
