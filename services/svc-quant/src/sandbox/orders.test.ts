import { describe, expect, it } from 'vitest';
import { createPaperBook } from './book.js';
import { runIsolate } from './isolate.js';

// J-algo-dev-05 #1 #2 #4 #5 #6: the paper book's orders obey their types, sizing and pre-trade checks.
// Every figure is a TEST simulation input; the fee is a labelled TEST 10 bps.
const limits = { maxOps: 5_000, maxSource: 8_000, run: { wallClockMs: 5_000, memoryBytes: 1_000_000, outputBytes: 1_000_000 } };
const run = (source: string, cash = '1000', feeBps: string | null = '10') =>
  runIsolate('javascript', source, createPaperBook({ startingCash: cash, venueVaultSet: false, feeBps }), limits, true);

describe('pyramiding and reversal (AL-orders-02)', () => {
  it('a resting limit buy counts as an entry: with pyramiding one, a second resting buy while flat is rejected with "limit hit" (#10371)', () => {
    const ran = run(
      `oms.setPyramiding(1);
oms.limitBuy("BTC-USD", "0.01", "49995", "gtc");
const second = oms.limitBuy("BTC-USD", "0.01", "49995", "gtc");
const market = oms.buy("BTC-USD", "0.01");
console.log(second.reason);
console.log(market.reason);`,
      '10000',
    );
    expect(ran.fills.filter((f) => f.side === 'buy')).toHaveLength(1);
    expect(ran.positions).toEqual([{ symbol: 'BTC-USD', qty: '0.01' }]);
    expect(ran.events.filter((e) => e.kind === 'rejected')).toEqual([
      expect.objectContaining({ order: 'o2', reason: 'limit hit' }),
      expect.objectContaining({ order: 'o3', reason: 'limit hit' }),
    ]);
    expect(ran.logs).toEqual(['limit hit', 'limit hit']);
  });

  it('a cancelled resting buy frees its entry again', () => {
    const ran = run(
      `oms.setPyramiding(1);
const a = oms.limitBuy("BTC-USD", "0.01", "40000", "gtc");
oms.cancel(a.id);
const b = oms.buy("BTC-USD", "0.01");
console.log(b.status);`,
      '10000',
    );
    expect(ran.logs).toEqual(['filled']);
    expect(ran.positions).toEqual([{ symbol: 'BTC-USD', qty: '0.01' }]);
  });
});
