import { describe, expect, it } from 'vitest';
import type { RealTrade } from '../plug/real-trades.ts';
import { add, neg } from './dec.ts';
import { money } from './format.ts';
import { besideOf, costsOf, findingsOf, sinceOf, unfundedOf } from './real-said.ts';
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

  // Catches: the last weeks told as a whole history, and figures that wait for funding told as final.
  it('names what is missing', () => {
    const past = {
      address: '',
      byKey: false,
      trades: [],
      from: 0,
      coming: null,
      cut: 0,
      open: 0,
      apart: '0',
      fundingApart: '0',
      coinFills: 0,
      olderUnread: false,
    };
    const day = () => '1 May';
    expect([sinceOf(past, day), besideOf(past)]).toEqual(['Since 1 May, the oldest trade the exchange lists', []]);
    expect(sinceOf({ ...past, olderUnread: true }, day)).toContain('couldn’t be read');
    expect(sinceOf({ ...past, coming: 'older' }, day)).toContain('So far only since 1 May');
    // Catches: a failure told while the funding is still on its way.
    expect(unfundedOf({ ...past, fundingApart: null })).toContain('couldn’t be read');
    expect(unfundedOf({ ...past, fundingApart: null, coming: 'older' })).toContain('still being read');
    expect(unfundedOf(past)).toBeNull();
    expect(besideOf({ ...past, cut: 1, open: 2, apart: '-3', fundingApart: '4', coinFills: 1 })).toEqual([
      '2 trades still open',
      '1 trade began before that list or paid a fee that isn’t in dollars, so it isn’t counted',
      'Their fills so far: −$3.00',
      '+$4.00 funding belongs to no single trade',
      '1 time a coin itself was bought or sold, not counted',
    ]);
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
