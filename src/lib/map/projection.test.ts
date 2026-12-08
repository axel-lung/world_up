import { describe, expect, it } from 'vitest';
import { frameOf, METRO_FRAME, project, unproject } from './projection';

describe('projection', () => {
  it('goes back to the same point', () => {
    const { x, y } = project(METRO_FRAME, 47.616, 1.517);
    const back = unproject(METRO_FRAME, x, y);
    expect(back.lat).toBeCloseTo(47.616, 9);
    expect(back.lon).toBeCloseTo(1.517, 9);
  });

  it('draws Paris inside metropolitan France, north of its middle', () => {
    const { x, y } = project(METRO_FRAME, 48.8566, 2.3522);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(METRO_FRAME.width);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(METRO_FRAME.height / 2);
  });

  it('finds the inset of an overseas point', () => {
    expect(frameOf(-21.1, 55.5).id).toBe('974');
    expect(frameOf(48.85, 2.35).id).toBe('metro');
  });
});
