// Attempts counted per key (a client's IP, an e-mail address), in memory like
// Better Auth's own limits: there is one web process. Nothing is logged.

export interface AttemptLimit {
  /** True when this key may try once more; counts the attempt. */
  allow(key: string, now?: number): boolean;
  /** Forgets the attempts of this key. */
  clear(key: string): void;
}

/** At most `max` attempts per key in a window, which starts at the first one and which refusals don't extend. */
export function createAttemptLimit({ max, windowMs }: { max: number; windowMs: number }): AttemptLimit {
  const attempts = new Map<string, { count: number; resetAt: number }>();
  return {
    allow(key, now = Date.now()) {
      if (attempts.size > 10_000) {
        for (const [other, entry] of attempts) if (entry.resetAt <= now) attempts.delete(other);
      }
      const entry = attempts.get(key);
      if (!entry || entry.resetAt <= now) {
        attempts.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      entry.count += 1;
      return entry.count <= max;
    },
    clear(key) {
      attempts.delete(key);
    },
  };
}
