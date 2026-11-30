export interface ThresholdWindowOptions {
  // How many events of one key within `windowMs` raise an alert.
  threshold: number;
  windowMs: number;
  // Quiet time of the key after an alert: its events only count as skipped.
  cooldownMs: number;
}

export type ThresholdDecision =
  | { alert: false }
  // `count`: events of the key in the window that raised the alert; `skipped`: events counted in
  // an earlier cooldown and not reported yet (by drain or a previous alert).
  | { alert: true; count: number; skipped: number };

interface KeyState {
  // Times of the events in the current (sliding) window, oldest first; never more than threshold.
  hits: number[];
  cooldownUntil: number;
  skipped: number;
}

// Counts events per key and reports when `threshold` of them fall within `windowMs` (a sliding
// window). After an alert the key is quiet for `cooldownMs`: its events are counted as skipped and
// the window starts again after the quiet time. The time comes from the caller, so tests set it.
// Keys are kept in memory and never removed: use it for a closed set of keys (a route template, a
// denial code), never for values from a client.
export class ThresholdWindow {
  private readonly keys = new Map<string, KeyState>();
  private readonly threshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;

  constructor({ threshold, windowMs, cooldownMs }: ThresholdWindowOptions) {
    if (!Number.isInteger(threshold) || threshold < 1) {
      throw new Error(
        `The threshold must be a positive integer, got ${threshold}`,
      );
    }
    if (!(windowMs > 0)) {
      throw new Error(`The window must be longer than 0 ms, got ${windowMs}`);
    }
    if (!(cooldownMs >= 0)) {
      throw new Error(`The cooldown must not be negative, got ${cooldownMs}`);
    }
    this.threshold = threshold;
    this.windowMs = windowMs;
    this.cooldownMs = cooldownMs;
  }

  hit(key: string, now: number): ThresholdDecision {
    let state = this.keys.get(key);
    if (state === undefined) {
      state = { hits: [], cooldownUntil: 0, skipped: 0 };
      this.keys.set(key, state);
    }
    if (now < state.cooldownUntil) {
      state.skipped += 1;
      return { alert: false };
    }
    state.hits = state.hits.filter((time) => now - time < this.windowMs);
    state.hits.push(now);
    if (state.hits.length < this.threshold) {
      return { alert: false };
    }
    const count = state.hits.length;
    const skipped = state.skipped;
    state.hits = [];
    state.skipped = 0;
    state.cooldownUntil = now + this.cooldownMs;
    return { alert: true, count, skipped };
  }

  // Sets the end of the key's cooldown to `until` (longer or shorter than the one hit() opened):
  // the caller's back-off, or a new quiet time while the events keep coming. Its events until then
  // count as skipped; the window starts again afterwards. An unknown key is started quiet.
  quietUntil(key: string, until: number): void {
    const state = this.keys.get(key);
    if (state === undefined) {
      this.keys.set(key, { hits: [], cooldownUntil: until, skipped: 0 });
      return;
    }
    state.hits = [];
    state.cooldownUntil = until;
  }

  // The events skipped in a cooldown that has ended, reset to 0; 0 while the cooldown lasts.
  drain(key: string, now: number): number {
    const state = this.keys.get(key);
    if (state === undefined || now < state.cooldownUntil) {
      return 0;
    }
    const skipped = state.skipped;
    state.skipped = 0;
    return skipped;
  }
}
