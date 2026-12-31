import { describe, expect, it } from 'vitest';
import type { RealTrade } from '../plug/real-trades.ts';
import { add, neg } from './dec.ts';
import { money } from './format.ts';
import { costsOf, findingsOf } from './real-said.ts';
import { closedIn, tradeResults } from './trade-results.ts';

let n = 0;
const AT = Date.parse('2026-12-01T10:00:00Z');
const trade = (side: 'long' | 'short', made: string, more: Partial<RealTrade> = {}): RealTrade => {
  const one = { fees: '1', funding: '0' as string | null, ...more };
  return {
    id: String(++n),
    market: 'BTC-PERP',
    side,
    size: '1',
    entry: '1',
    exit: '1',
    made,
    fundingWhole: true,
    openedAt: AT,
    closedAt: AT + 60_000 * n,
    ...one,
    result: add(made, neg(one.fees), one.funding ?? '0'),
  };
};
const read = (trades: readonly RealTrade[], funded = true) =>
  findingsOf(trades, funded).map(({ id, parts }) => [id, parts.map(({ words }) => words).join('')]);

describe('what is worth knowing first', () => {
  it('says which side lost and which made, and what the costs did', () => {
    const said = read([trade('long', '9301'), trade('short', '-4119'), trade('long', '1', { fees: '-1', funding: '-2' })]);
    expect(said[0]).toEqual(['sides', 'Your shorts lost $4,120.00, your longs made $9,300.00.']);
    expect(said[1]).toEqual(['costs', 'Before costs you made $5,183.00. Fees took $1.00. Funding cost $2.00.']);
  });

  // Catches: a loss told as a gain, and a share of a loss, which means nothing.
  it('adds the costs to a loss, and names a payment for what it is', () => {
    expect(read([trade('long', '-10')])).toEqual([
      ['sides', 'Your 1 trade, a long, lost $11.00.'],
      ['costs', 'Before costs you lost $10.00. Fees added $1.00.'],
    ]);
    expect(read([trade('short', '10', { fees: '-1', funding: '3' })])[1]).toEqual([
      'costs',
      'Before costs you made $10.00. The exchange paid you $1.00 in fees. Funding brought $3.00.',
    ]);
    expect(read([trade('short', '10', { funding: null })], false)[1]![1]).not.toContain('unding');
  });

  // Catches: a sentence that says another sum than the trades it opens.
  it('says in each part exactly what the trades it opens come to', () => {
    const trades = Array.from({ length: 60 }, (_, i) =>
      trade(i % 3 ? 'long' : 'short', String(i % 4 ? 37 * i : -211 * i), {
        market: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'][i % 3]!,
        openedAt: AT + i * 7 * 3_600_000,
        closedAt: AT + i * 7 * 3_600_000 + (i % 5) * 3_600_000 + 1,
      }),
    );
    const found = findingsOf(trades, true);
    expect(found.length).toBeGreaterThanOrEqual(4);
    const sides = found[0]!.parts.filter(({ of }) => of?.side);
    expect(sides).toHaveLength(2);
    const pressed = found.flatMap(({ parts }) => parts.filter(({ of }) => of?.side || of?.market || of?.only));
    for (const { words, of } of pressed) {
      const { total } = tradeResults(
        closedIn(trades, { from: -Infinity, market: of!.market ?? null, side: of!.side ?? null, setup: null, only: of!.only ?? null }),
      );
      expect(words).toContain(`${total.startsWith('-') ? 'lost' : 'made'} $${money(total.replace('-', ''))}`);
    }
    expect(found.map(({ id }) => id)).toContain('markets');
    const { result, made, fees, funding } = costsOf(trades);
    expect(result).toBe(add(made, neg(fees), funding));
    expect(result).toBe(tradeResults(trades).total);
  });

  it('proposes the stop only where trades lost more than the average loss, and says what fills can’t tell', () => {
    const trades = [...[-10, -10, -10, -10, -110].map((made) => trade('long', String(made), { fees: '0' })), trade('long', '500')];
    const stop = read(trades).find(([id]) => id === 'stop')!;
    expect(stop[1]).toBe(
      '1 trade lost more than your average loss of $30.00. Closed at that loss, it would have cost $80.00 less, before slippage. Whether a winner first fell that far too, fills don’t say.',
    );
    expect(read(trades.slice(1)).some(([id]) => id === 'stop')).toBe(false);
  });
});
