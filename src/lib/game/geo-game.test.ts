import { describe, expect, it } from 'vitest';
import { geoCoins, geoScore, MAX_GEO_SCORE, validPoint } from './geo-game';

describe('geoScore', () => {
  it('gives the maximum close to the monument, less and less farther', () => {
    expect(geoScore(0)).toBe(MAX_GEO_SCORE);
    expect(geoScore(250)).toBe(MAX_GEO_SCORE);
    // The examples /rules publishes
    expect(geoScore(10_000)).toBe(4536);
    expect(geoScore(50_000)).toBe(3040);
    expect(geoScore(200_000)).toBe(678);
    expect(geoScore(1_000_000)).toBeLessThan(1);
    expect(geoScore(9_000_000)).toBe(0);
  });

  it('never rewards a distance that makes no sense', () => {
    expect(geoScore(-1)).toBe(0);
    expect(geoScore(Number.NaN)).toBe(0);
  });
});

describe('geoCoins', () => {
  it('pays one coin per so many points, rounded down', () => {
    expect(geoCoins(24_999, 1000)).toBe(24);
    expect(geoCoins(500, 1000)).toBe(0);
    expect(geoCoins(500, 0)).toBe(0);
  });
});

describe('validPoint', () => {
  it('takes real coordinates only', () => {
    expect(validPoint(48.85, 2.35)).toBe(true);
    expect(validPoint(91, 0)).toBe(false);
    expect(validPoint(Number.POSITIVE_INFINITY, 0)).toBe(false);
  });
});
