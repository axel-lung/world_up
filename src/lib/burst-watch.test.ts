import { describe, expect, it } from 'vitest';
import { createBurstWatch } from './burst-watch';

describe('createBurstWatch', () => {
  it('tells once when the threshold is reached, then again in a later window', () => {
    const watch = createBurstWatch({ threshold: 3, windowMs: 1000 });
    expect([0, 1, 2, 3, 4].map((now) => watch.add(now))).toEqual([null, null, 3, null, null]);
    expect([1000, 1001, 1002].map((now) => watch.add(now))).toEqual([null, null, 3]);
  });

  it('forgets events further apart than the window', () => {
    const watch = createBurstWatch({ threshold: 2, windowMs: 1000 });
    expect([0, 1000, 2000, 3000].map((now) => watch.add(now))).toEqual([null, null, null, null]);
  });
});
