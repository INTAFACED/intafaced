import { describe, expect, it } from 'vitest';
import { levelsThatFit } from './ladder-fit';

describe('how many whole levels the docked book draws a side', () => {
  // Catches: a book that draws a level its panel cuts in half, so a price or a size at the edge is misread.
  it('fills the panel with whole levels on both sides and never a part of one', () => {
    expect(levelsThatFit(400, 80, 16, 0)).toBe(10);
    expect(levelsThatFit(415, 80, 16, 0)).toBe(10);
    expect(levelsThatFit(400, 80 + 16 * 40, 16, 40)).toBe(10);
  });

  // Catches: a panel dragged very small that shows an empty book instead of the best bid and ask.
  it('keeps the best price of each side in a panel too small for more, and waits for a panel that has no height', () => {
    expect(levelsThatFit(40, 80, 16, 0)).toBe(1);
    expect(levelsThatFit(0, 80, 16, 0)).toBeNull();
    expect(levelsThatFit(400, 80, 0, 0)).toBeNull();
  });
});
