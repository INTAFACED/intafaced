import { describe, expect, it } from 'vitest';
import { REQUOTE_WAIT_MS, untilQuoted } from './book-wait.mjs';

// A posting freeze that meets the maker's BTC/USDT turn leaves the book with no ask ("0/6 quotes resting; last refusal
// 400 posting_frozen") until its next turn, 30 to 45 s later; a market buy before then is refused
// trade.no_reference_price. The book below replays that gap on a fake clock.
const QUOTED = { bids: [['65270.00', '0.05']], asks: [['65284.45', '0.05']] };
const FROZEN_EMPTY = { bids: [['65270.00', '0.05']], asks: [] };

/** A fake clock and a book that stays empty of asks until `quotedAt` ms after the start. */
function replay(quotedAt) {
  let t = 0;
  return {
    now: () => t,
    between: async (ms) => {
      t += ms;
    },
    read: async () => (t >= quotedAt ? QUOTED : FROZEN_EMPTY),
  };
}

describe('untilQuoted', () => {
  it('returns the best bid and ask once the maker quotes the book', async () => {
    const book = replay(0);
    await expect(untilQuoted(book.read, { symbol: 'BTC/USDT', waitMs: 1_000, ...book })).resolves.toMatchObject({
      bid: '65270.00',
      ask: '65284.45',
    });
  });

  it('refuses by name when the book stays without an ask past the wait', async () => {
    const book = replay(Infinity);
    await expect(untilQuoted(book.read, { symbol: 'BTC/USDT', waitMs: 15_000, ...book })).rejects.toThrow(
      'the BTC/USDT book has no bid or no ask',
    );
  });

  it("waits out a maker turn lost to a posting freeze: the run's 45 s gap needs more than the 15 s default", async () => {
    const short = replay(45_000);
    await expect(untilQuoted(short.read, { symbol: 'BTC/USDT', waitMs: 15_000, ...short })).rejects.toThrow('no bid or no ask');
    const book = replay(45_000);
    await expect(untilQuoted(book.read, { symbol: 'BTC/USDT', waitMs: REQUOTE_WAIT_MS, ...book })).resolves.toMatchObject({
      ask: '65284.45',
    });
    expect(book.now()).toBeGreaterThanOrEqual(45_000);
  });

  it('covers a full maker cycle by its own bound (4 cycles of 8 s and a minute)', () => {
    expect(REQUOTE_WAIT_MS).toBe(92_000);
  });
});
