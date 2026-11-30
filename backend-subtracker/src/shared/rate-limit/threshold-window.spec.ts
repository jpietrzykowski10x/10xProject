import { ThresholdWindow } from './threshold-window.js';

const MINUTE = 60_000;
const START = 1_000_000;

function subject(): ThresholdWindow {
  return new ThresholdWindow({
    threshold: 3,
    windowMs: 10 * MINUTE,
    cooldownMs: 15 * MINUTE,
  });
}

describe('ThresholdWindow', () => {
  it('raises an alert on the event that reaches the threshold', () => {
    const window = subject();

    expect(window.hit('a', START)).toEqual({ alert: false });
    expect(window.hit('a', START + 1)).toEqual({ alert: false });
    expect(window.hit('a', START + 2)).toEqual({
      alert: true,
      count: 3,
      skipped: 0,
    });
  });

  it('counts only the events within the window', () => {
    const window = subject();
    window.hit('a', START);
    window.hit('a', START + 2 * MINUTE);

    // The first event left the window exactly 10 minutes after it.
    expect(window.hit('a', START + 10 * MINUTE)).toEqual({ alert: false });
    expect(window.hit('a', START + 10 * MINUTE + 1)).toEqual({
      alert: true,
      count: 3,
      skipped: 0,
    });
  });

  it('keeps an event at the last millisecond of the window', () => {
    const window = subject();
    window.hit('a', START);
    window.hit('a', START + 1);

    expect(window.hit('a', START + 10 * MINUTE - 1)).toMatchObject({
      alert: true,
    });
  });

  it('is quiet during the cooldown and reports the skipped events with the next alert', () => {
    const window = subject();
    for (let i = 0; i < 3; i++) {
      window.hit('a', START);
    }

    for (let i = 0; i < 5; i++) {
      expect(window.hit('a', START + 15 * MINUTE - 1)).toEqual({
        alert: false,
      });
    }

    // The window starts again after the cooldown.
    const afterCooldown = START + 15 * MINUTE;
    window.hit('a', afterCooldown);
    window.hit('a', afterCooldown);
    expect(window.hit('a', afterCooldown)).toEqual({
      alert: true,
      count: 3,
      skipped: 5,
    });
  });

  it('drains the skipped events only after the cooldown, once', () => {
    const window = subject();
    for (let i = 0; i < 5; i++) {
      window.hit('a', START);
    }

    expect(window.drain('a', START + 15 * MINUTE - 1)).toBe(0);
    expect(window.drain('a', START + 15 * MINUTE)).toBe(2);
    expect(window.drain('a', START + 15 * MINUTE)).toBe(0);

    // What was drained is not reported again by the next alert.
    for (let i = 0; i < 2; i++) {
      window.hit('a', START + 16 * MINUTE);
    }
    expect(window.hit('a', START + 16 * MINUTE)).toEqual({
      alert: true,
      count: 3,
      skipped: 0,
    });
  });

  it('lets the caller set the end of the cooldown', () => {
    const window = subject();
    for (let i = 0; i < 4; i++) {
      window.hit('a', START);
    }

    window.quietUntil('a', START + 30 * MINUTE);

    expect(window.drain('a', START + 15 * MINUTE)).toBe(0);
    for (let i = 0; i < 3; i++) {
      expect(window.hit('a', START + 29 * MINUTE)).toEqual({ alert: false });
    }
    expect(window.drain('a', START + 30 * MINUTE)).toBe(4);
    window.hit('a', START + 30 * MINUTE);
    window.hit('a', START + 30 * MINUTE);
    expect(window.hit('a', START + 30 * MINUTE)).toEqual({
      alert: true,
      count: 3,
      skipped: 0,
    });
  });

  it('starts an unknown key quiet', () => {
    const window = subject();
    window.quietUntil('a', START + MINUTE);

    expect(window.hit('a', START)).toEqual({ alert: false });
    expect(window.drain('a', START + MINUTE)).toBe(1);
  });

  it('drains nothing for an unknown key', () => {
    expect(subject().drain('a', START)).toBe(0);
  });

  it('counts every key on its own', () => {
    const window = subject();
    window.hit('a', START);
    window.hit('a', START);

    expect(window.hit('b', START)).toEqual({ alert: false });
    expect(window.hit('a', START)).toMatchObject({ alert: true });
  });

  it('refuses a threshold below 1, an empty window or a negative cooldown', () => {
    expect(
      () => new ThresholdWindow({ threshold: 0, windowMs: 1, cooldownMs: 0 }),
    ).toThrow();
    expect(
      () => new ThresholdWindow({ threshold: 1, windowMs: 0, cooldownMs: 0 }),
    ).toThrow();
    expect(
      () => new ThresholdWindow({ threshold: 1, windowMs: 1, cooldownMs: -1 }),
    ).toThrow();
  });
});
