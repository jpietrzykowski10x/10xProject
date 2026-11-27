export interface FixedWindowLimiterOptions {
  // How many calls of one key the window lets through.
  limit: number;
  windowMs: number;
}

export interface LimiterDecision {
  allowed: boolean;
  // When the window of this call ends: the caller drains the refused calls then.
  windowEndsAt: number;
}

interface KeyWindow {
  start: number;
  allowed: number;
  suppressed: number;
  // Refused in windows that have ended and not drained yet (a call opened a new window first).
  carried: number;
}

// At most `limit` calls per key in a fixed window, which starts with the first call of the key
// (and, after it ends, with the next call). Refused calls are counted until drain() reports them
// once after their window ends. The time comes from the caller, so tests set it.
// Keys are kept in memory and never removed: use it for a closed set of keys, never for values
// from a client.
export class FixedWindowLimiter {
  private readonly windows = new Map<string, KeyWindow>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor({ limit, windowMs }: FixedWindowLimiterOptions) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`The limit must be a positive integer, got ${limit}`);
    }
    if (!(windowMs > 0)) {
      throw new Error(`The window must be longer than 0 ms, got ${windowMs}`);
    }
    this.limit = limit;
    this.windowMs = windowMs;
  }

  take(key: string, now: number): LimiterDecision {
    const previous = this.windows.get(key);
    let window = previous;
    if (window === undefined || now - window.start >= this.windowMs) {
      window = {
        start: now,
        allowed: 0,
        suppressed: 0,
        carried: (previous?.carried ?? 0) + (previous?.suppressed ?? 0),
      };
      this.windows.set(key, window);
    }
    const windowEndsAt = window.start + this.windowMs;

    if (window.allowed >= this.limit) {
      window.suppressed += 1;
      return { allowed: false, windowEndsAt };
    }
    window.allowed += 1;
    return { allowed: true, windowEndsAt };
  }

  // The calls refused in windows of the key that have ended by `now`, reset to 0, so each is
  // reported once. A window still open keeps its count.
  drain(key: string, now: number): number {
    const window = this.windows.get(key);
    if (window === undefined) {
      return 0;
    }
    let refused = window.carried;
    window.carried = 0;
    if (now - window.start >= this.windowMs) {
      refused += window.suppressed;
      window.suppressed = 0;
    }
    return refused;
  }
}
