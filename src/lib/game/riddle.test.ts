import { describe, expect, it } from 'vitest';
import { cropRect, lastStep, orderChoices, pickDecoys, RIDDLE_STEPS, riddleCoins, riddleLost, riddleStep } from './riddle';
import { ROUND_GRACE_MS, roundExpired, roundRemainingMs } from './round-clock';
import type { MiniGameRules } from './rules';

const sequence = (values: number[]) => {
  let i = 0;
  return (max: number) => values[i++ % values.length] % max;
};

describe('cropRect', () => {
  it('stays inside the photo, even around a focus near its edge', () => {
    for (const [fx, fy] of [[0, 0], [1, 1], [0.5, 0.5], [0.95, 0.1]]) {
      for (let step = 0; step <= lastStep; step++) {
        const rect = cropRect(800, 600, fx, fy, step);
        expect(rect.left).toBeGreaterThanOrEqual(0);
        expect(rect.top).toBeGreaterThanOrEqual(0);
        expect(rect.left + rect.width).toBeLessThanOrEqual(800);
        expect(rect.top + rect.height).toBeLessThanOrEqual(600);
      }
    }
  });

  it('widens with each step, the last one the whole photo', () => {
    const widths = RIDDLE_STEPS.map((_, step) => cropRect(800, 600, 0.4, 0.6, step).width);
    expect(widths).toEqual([...widths].sort((a, b) => a - b));
    expect(cropRect(800, 600, 0.4, 0.6, lastStep)).toEqual({ left: 0, top: 0, width: 800, height: 600 });
  });

  it('holds the previous step’s detail', () => {
    for (let step = 1; step <= lastStep; step++) {
      const inner = cropRect(800, 600, 0.7, 0.35, step - 1);
      const outer = cropRect(800, 600, 0.7, 0.35, step);
      expect(outer.left).toBeLessThanOrEqual(inner.left);
      expect(outer.top).toBeLessThanOrEqual(inner.top);
      expect(outer.left + outer.width).toBeGreaterThanOrEqual(inner.left + inner.width);
      expect(outer.top + outer.height).toBeGreaterThanOrEqual(inner.top + inner.height);
    }
  });
});

describe('riddleCoins and riddleStep', () => {
  const rules = { riddleCoinsFirst: 20, riddleCoinsSecond: 10, riddleCoinsThird: 5 } as MiniGameRules;

  it('pays less with each try, nothing at the fourth', () => {
    expect([1, 2, 3, 4].map((tries) => riddleCoins(rules, tries))).toEqual([20, 10, 5, 0]);
  });

  it('widens with each wrong answer, shows everything once solved', () => {
    expect(riddleStep(0, false)).toBe(0);
    expect(riddleStep(2, false)).toBe(2);
    expect(riddleStep(9, false)).toBe(lastStep);
    expect(riddleStep(0, true)).toBe(lastStep);
  });

  it('is lost after four losses, not before', () => {
    expect(riddleLost(3)).toBe(false);
    expect(riddleLost(4)).toBe(true);
  });
});

describe('round clock', () => {
  const start = new Date('2026-12-09T10:00:00Z');
  const at = (ms: number) => new Date(start.getTime() + ms);

  it('shows the time left, never below zero', () => {
    expect(roundRemainingMs(start, 30, at(12_000))).toBe(18_000);
    expect(roundRemainingMs(start, 30, at(40_000))).toBe(0);
  });

  it('still takes an answer within the grace past the deadline', () => {
    expect(roundExpired(start, 30, at(30_000 + ROUND_GRACE_MS))).toBe(false);
    expect(roundExpired(start, 30, at(30_001 + ROUND_GRACE_MS))).toBe(true);
  });
});

describe('pickDecoys', () => {
  const answer = { id: 1, name: 'château de chambord', family: 'château' };
  const candidates = [
    answer,
    { id: 2, name: 'château de blois', family: 'château' },
    { id: 3, name: 'château de chenonceau', family: 'château' },
    { id: 4, name: 'cathédrale de reims', family: 'cathédrale' },
    { id: 5, name: 'château de blois', family: 'château' },
    { id: 6, name: 'pont du gard', family: 'pont' },
  ];

  it('takes the answer’s family first, then any, never a name twice nor the answer', () => {
    const decoys = pickDecoys(answer, candidates, sequence([0, 0, 0, 0]));
    const names = decoys.map((card) => card.name);
    expect(decoys).toHaveLength(3);
    expect(new Set(names).size).toBe(3);
    expect(names).not.toContain(answer.name);
    expect(names).toEqual(expect.arrayContaining(['château de blois', 'château de chenonceau']));
  });

  it('gives fewer when the catalogue is too small', () => {
    expect(pickDecoys(answer, [answer, candidates[1]], sequence([0]))).toHaveLength(1);
  });
});

describe('orderChoices', () => {
  it('orders by name, so the answer’s place tells nothing', () => {
    expect(orderChoices([{ id: 3, name: 'b' }, { id: 1, name: 'a' }]).map((c) => c.id)).toEqual([1, 3]);
  });
});
