import { doublingBackoff } from './backoff.js';

const MINUTE = 60 * 1000;
const OPTIONS = { firstMs: 15 * MINUTE, maxMs: 6 * 60 * MINUTE };

describe('doublingBackoff', () => {
  it('doubles with every step up to the cap', () => {
    expect(
      [0, 1, 2, 3, 4, 5, 6, 7].map(
        (step) => doublingBackoff(step, OPTIONS) / MINUTE,
      ),
    ).toEqual([15, 30, 60, 120, 240, 360, 360, 360]);
  });

  it('treats a negative step as the first one', () => {
    expect(doublingBackoff(-3, OPTIONS)).toBe(15 * MINUTE);
  });

  it('stays at the cap for a huge step', () => {
    expect(doublingBackoff(5000, OPTIONS)).toBe(6 * 60 * MINUTE);
  });
});
