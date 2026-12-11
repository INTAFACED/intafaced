import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createPaperBook } from './book.js';

// A cap must count the right set: the pyramiding limit counts the entries filled since the position was flat and the
// resting limit buys, each an entry the position may still take.
// Every figure is a TEST simulation input; the fee is a labelled TEST 10 bps and the marks are the fixture marks.
const SYMBOLS = ['BTC-USD', 'ETH-USD'] as const;
type Pair = (typeof SYMBOLS)[number];
/** A limit below the fixture mark rests; one above it is marketable and fills at the mark. */
const LIMITS: Record<Pair, { rests: string; fills: string }> = {
  'BTC-USD': { rests: '49000', fills: '51000' },
  'ETH-USD': { rests: '2900', fills: '3100' },
};

const symbol = fc.constantFrom(...SYMBOLS);
const qty = fc.constantFrom('0.01', '0.02');
const op = fc.oneof(
  fc.record({ kind: fc.constant('buy' as const), symbol, qty }),
  fc.record({ kind: fc.constant('limitBuy' as const), symbol, qty, rests: fc.boolean(), tif: fc.constantFrom('gtc', 'ioc') }),
  fc.record({ kind: fc.constant('sell' as const), symbol, all: fc.boolean() }),
  fc.record({ kind: fc.constant('cancel' as const), pick: fc.nat() }),
);

describe('paper book pyramiding (AL-orders-02, count-caps-wrong-set)', () => {
  // Catches: a pyramiding cap that counts the wrong set, such as only filled entries while resting limit buys slip past
  // it and later all fill into one position, or a cancelled resting buy or a closed position still holding a slot.
  // Example tests pin one hand-picked order sequence each; random mixes of market, resting and marketable limit buys,
  // cancels and sells across two symbols reach the orderings those examples never wrote down.
  it('a buy is refused "limit hit" exactly when the entries filled since flat plus the resting buys reach the limit, and the refusal adds nothing', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3 }), fc.array(op, { maxLength: 30 }), (limit, ops) => {
        const book = createPaperBook({ startingCash: '100000000', venueVaultSet: false, feeBps: '10' });
        book.setPyramiding(String(limit));
        const entries = new Map<Pair, number>();
        const resting = new Map<string, Pair>();
        const ids: string[] = [];
        const restingOf = (s: Pair) => [...resting.values()].filter((one) => one === s).length;
        for (const o of ops) {
          if (o.kind === 'cancel') {
            const id = ids[o.pick % Math.max(ids.length, 1)];
            if (id !== undefined && book.cancel(id).status === 'cancelled') resting.delete(id);
            continue;
          }
          const s = o.symbol;
          const before = book.position(s);
          if (o.kind === 'sell') {
            const ack = book.sell(s, o.all || before === '0' ? before : '0.005');
            if (ack.status === 'filled' && book.position(s) === '0') entries.set(s, 0);
            continue;
          }
          const held = (before === '0' ? 0 : (entries.get(s) ?? 0)) + restingOf(s);
          const fills = book.fills().length;
          const ack = o.kind === 'buy' ? book.buy(s, o.qty) : book.limitBuy(s, o.qty, o.rests ? LIMITS[s].rests : LIMITS[s].fills, o.tif);
          ids.push(ack.id);
          expect({ held, limit, refused: ack.reason === 'limit hit' }).toEqual({ held, limit, refused: held >= limit });
          if (ack.status === 'rejected') {
            expect([book.position(s), book.fills().length]).toEqual([before, fills]);
          } else if (ack.status === 'filled') {
            entries.set(s, before === '0' ? 1 : (entries.get(s) ?? 0) + 1);
          } else if (ack.status === 'accepted') {
            resting.set(ack.id, s);
          }
        }
      }),
      { includeErrorInReport: true },
    );
  });
});
