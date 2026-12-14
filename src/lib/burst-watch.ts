export interface BurstWatch {
  /** Counts one event: how many there were, the moment they reach the threshold, otherwise null. */
  add(now?: number): number | null;
}

/** Tells once per window that events came in a burst. The window starts at the first one. */
export function createBurstWatch({ threshold, windowMs }: { threshold: number; windowMs: number }): BurstWatch {
  let count = 0;
  let endsAt = 0;
  return {
    add(now = Date.now()) {
      if (now >= endsAt) {
        count = 0;
        endsAt = now + windowMs;
      }
      count += 1;
      return count === threshold ? count : null;
    },
  };
}
