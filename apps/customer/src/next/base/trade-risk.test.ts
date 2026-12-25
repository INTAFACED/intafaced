import { expect, test } from 'vitest';
import type { WhatIf } from '../plug.ts';
import { byLoss } from './trade-risk.ts';

const long = { market: 'ONE', mark: '100', side: 'long', guardsRead: 'known' } as const;
const short = { market: 'TWO', mark: '320', side: 'short', guardsRead: 'known' } as const;
const row = (market: string, profit: string, ends: 'stop' | 'liquidation' | null = null) => ({ market, profit, ends });

// Catches a protected large long hiding the larger loss on a short, or comparing the
// profitable short from entry to a liquidation distance instead of the same move.
test('only the chosen market moves, but change comes from the whole account, after stops', () => {
  const moves: Record<string, string>[] = [];
  const rows = byLoss(
    (prices) => {
      moves.push(prices);
      const gone = !!prices.TWO;
      return {
        equity: null,
        free: null,
        openProfit: '960',
        change: gone ? '-40.000000000000000001' : '-40',
        positions: [row('ONE', '10', gone ? 'liquidation' : 'stop'), row('TWO', '950', gone ? 'liquidation' : null)],
      };
    },
    [long, short],
  );
  expect(moves).toEqual([{ ONE: '95' }, { TWO: '336' }]);
  expect(rows.map((r) => r.trade.market)).toEqual(['TWO', 'ONE']);
  expect(rows[0]?.liquidated).toEqual(['ONE', 'TWO']);
});

// Catches using the covered quantity for the whole trade or showing an unread trade as a zero loss.
test('a changed percentage applies to each side, including an uncovered remainder', () => {
  const rows = byLoss(
    (prices): WhatIf => {
      const one = prices.ONE === '98.5';
      return {
        equity: null,
        free: null,
        openProfit: '35',
        change: one ? '-1.25' : '0',
        unsure: true,
        positions: [{ ...row('ONE', '35'), met: [{ what: 'stop', price: '99' }] }],
      };
    },
    [short, long],
    1.5,
  );
  expect(rows.map((r) => [r.trade.market, r.change, r.unsure])).toEqual([
    ['ONE', '-1.25', true],
    ['TWO', null, true],
  ]);
});

// Catches: a trade of $14,803 that "loses $2,077 at 5 %" without a word about the buys that fill on the way (beta, 25 Dec 2026).
test('a row knows how many waiting orders join it, and its own stop and target are none', () => {
  const met = [
    { what: 'buy', price: '99' },
    { what: 'buy', price: '98' },
    { what: 'stop', price: '97' },
  ] as const;
  const [first] = byLoss(
    (): WhatIf => ({ equity: null, free: null, openProfit: '0', change: '-9', positions: [{ ...row('ONE', '-9'), fills: 3, met }] }),
    [long],
  );
  expect(first?.joins).toBe(2);
});
