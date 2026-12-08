// "Où est-ce ?" (decided on 2026-12-08), the pure part: the points for a
// guess, the coins for a day. src/lib/game/geo-games.ts runs it.

export const MAX_GEO_SCORE = 5000;

// A guess this close scores the maximum; past it the score halves every 69 km
const FULL_SCORE_METRES = 250;
const SCORE_SCALE_METRES = 100_000;

/** Points for a guess this far from the monument: 5,000 down to 0. */
export function geoScore(distanceMetres: number): number {
  if (!Number.isFinite(distanceMetres) || distanceMetres < 0) return 0;
  if (distanceMetres <= FULL_SCORE_METRES) return MAX_GEO_SCORE;
  return Math.round(MAX_GEO_SCORE * Math.exp(-(distanceMetres - FULL_SCORE_METRES) / SCORE_SCALE_METRES));
}

/** The day's coins: one per so many points scored over all its photos. */
export function geoCoins(total: number, pointsPerCoin: number): number {
  return pointsPerCoin > 0 ? Math.floor(total / pointsPerCoin) : 0;
}

/** A point anyone could place on a map: real latitude and longitude. */
export function validPoint(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}
