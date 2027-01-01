/**
 * A list of markets that counts in another dollar coin: each amount in dollars at the rate the account was converted with, worked out by hand at 0.995 and
 * at 1.005, and no figure where nobody knows that rate (#19862). TEST figures.
 */
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import { describe, expect, it } from 'vitest';
import { hurtFixture } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import type { HurtAccount } from '../../features/trade/risk/hurt';
import type { VenueApi, VenuePosition } from '../../features/trade/venue-api';
import { behindEach, inDollars, rateOf, ratesEach } from '../base/aside';
import { bareTradesLine, bareTradesOf } from '../base/bare-trades';
import { unprotected } from '../base/command/questions';
import type { Account, Dec, Draft, Position, Short } from '../plug';
import type { Facts } from '../plug/lines';
import { whatIf } from './act';
import { leave } from './lines/leave';
import { exchange } from './orders/exchange.testkit';
import { sumsOnce } from './risk/suppose';

const OIL = 'flx:OIL-PERP';
const none = { free: null, marginUsed: null };
/** $1,000 in the main list, and 1,000 USDH behind the other one. */
const holds = (rate: Dec | null, dollars: Dec | null, all: Dec | null): Account => ({
  equity: '1000',
  free: null,
  marginUsed: '0',
  withdrawable: '0',
  openProfit: '0',
  together: {
    equity: all,
    ...none,
    lists: [
      { list: '', equity: '1000', rate: '1', ...none },
      { list: 'flx', equity: dollars, rate, ...none },
    ],
  },
});
const low = holds('0.995', '995', '1995');
const high = holds('1.005', '1005', '2005');
const unknown = holds(null, null, null);

it('the rate has one source, and it is never 1 because nobody knows it', () => {
  const oil = { market: OIL, dollar: 'USDH' };
  expect([low, high, unknown, null].map((a) => rateOf(a, oil))).toEqual(['0.995', '1.005', null, null]);
  expect([low, high, unknown, null].map((a) => inDollars(oil, '898', a))).toEqual(['893.51', '902.49', null, null]);
  // one balance behind everything names no rate, and what counts in USDC needs none
  expect(rateOf({ together: undefined }, oil)).toBeNull();
  expect(rateOf({ together: undefined }, { market: 'xyz:TSLA-PERP' })).toBe('1');
  // the money of that list isn't read, so nobody knows what lies there
  expect(rateOf({ together: { equity: null, ...none, lists: [] } }, { market: OIL, dollar: null })).toBeNull();
});

describe('what if', () => {
  const held = (symbol: string): VenuePosition => ({
    symbol,
    side: 'long',
    size: '10',
    entryPrice: '100',
    markPrice: '100',
    unrealisedPnl: '0',
    marginMode: 'cross',
    margin: '100',
    leverageBps: 100_000,
    liquidationPrice: { known: false },
  });
  const rules = hurtFixture('isolated').markets!.find((one) => one.symbol === 'ETH-PERP')!;
  const own = (coin: string): HurtAccount => ({
    positions: [held('BTC-PERP'), held(OIL)],
    orders: [],
    protections: [],
    markets: ['BTC-PERP', OIL].map((symbol) => ({
      ...rules,
      symbol,
      mark: { known: true, value: '100' },
      ...(symbol === OIL ? { marginAccount: { known: true, value: { name: 'TEST', collateralAsset: coin, marginMode: 'cross' } } } : {}),
    })) as HurtAccount['markets'],
    mode: 'standard',
    crossAvailable: '900',
  });
  const at = (a: Account | null, prices: Record<string, string>, coin = 'USDH') =>
    whatIf(prices, { account: own(coin), sums: { equity: a?.together?.equity ?? '1000', ...none }, rates: a });

  // Catches: 10 × 10 = 100 USDH added to $1,995 as if they were $100.
  it('a move of 100 USDH is $99.50 and $100.50, beside $100 of BTC', () => {
    expect(at(low, { [OIL]: '110' })).toMatchObject({ change: '99.5', equity: '2094.5', openProfit: '99.5' });
    expect(at(high, { [OIL]: '110' })).toMatchObject({ change: '100.5', equity: '2105.5', openProfit: '100.5' });
    expect(at(low, { [OIL]: '110', 'BTC-PERP': '110' })).toMatchObject({ change: '199.5', equity: '2194.5' });
  });

  it('has no sum at no known rate, and still has one where that trade doesn’t move', () => {
    const moved = at(null, { [OIL]: '110' });
    expect(moved).toMatchObject({ equity: null, openProfit: null });
    expect(moved.change).toBeUndefined();
    expect(at(null, { 'BTC-PERP': '110' })).toMatchObject({ change: '100', equity: '1100' });
    expect(at(null, { [OIL]: '110' }, 'USDC')).toMatchObject({ change: '100', equity: '1100' });
  });
});

// Catches: a fee of 1.00 USDH taken off $1,995 as $1.00, half a cent too much.
it('the whole account after a trade there: a fee of 1.00 is $0.995 and $1.005', () => {
  const apart = (equity: string): Short => ({ equity, ...none, apart: true });
  const after = (a: Account | null) => sumsOnce({ before: apart('1000'), after: apart('999') }, OIL, a).equity;
  expect([low, high, unknown, null].map(after)).toEqual(['1994.005', '2003.995', null, null]);
});

describe('what a trade without a stop can cost', () => {
  const trade = (more: Partial<Position> = {}): Position => ({
    market: OIL,
    side: 'long',
    size: '20',
    entry: '100',
    mark: '100',
    value: '2000',
    profit: '-2',
    share: '0',
    margin: '900',
    leverage: '10',
    marginMode: 'isolated',
    dollar: 'USDH',
    liquidation: '60',
    room: '0.4',
    stop: null,
    target: null,
    guards: [],
    guardsRead: 'known',
    paid: null,
    openedAt: 0,
    ...more,
  });
  const NOW = Date.UTC(2026, 11, 26, 9);
  const known = <T>(value: T) => ({ is: 'known' as const, at: NOW, value });
  const day = (down: string) => ({ [OIL]: { down, up: '0.2' } });
  const line = (a: Account, pos: Position, down: string) => {
    const facts = { now: NOW, mode: 'test', account: known(a), positions: known([pos]), orders: known([]), markets: known([]) };
    return leave({ ...facts, quotes: known({}), dangers: known([]), worstDay: day(down) } as Facts)!.stake;
  };
  const search = (a: Account, pos: Position, down: string) =>
    unprotected(OIL, {
      now: NOW,
      equity: '1',
      positions: [pos],
      worstDay: day(down),
      backingEquity: behindEach(a, [pos]),
      rates: ratesEach(a, [pos]),
    })!.cost;
  const walk = (a: Account, pos: Position, down: string) =>
    bareTradesLine(
      bareTradesOf([pos], { backingEquity: behindEach(a, [pos]), rates: ratesEach(a, [pos]), apart: true, worstDay: day(down) }),
    )!.cost;

  // Catches: 898 USDH said as $898, where $893.51 is all that can go. Half of 2,000 USDH is more than lies behind it.
  it.each([
    ['0.995', low, '893.51'],
    ['1.005', high, '902.49'],
  ])('at %s the 898 behind it are that many dollars, on Home, in the search and before they leave', (_, a, most) => {
    for (const said of [line, search, walk]) expect(said(a, trade(), '0.5')).toBe(most);
  });

  // 45 % of 200 USDH is 90: $89.55 and $90.45. On shared money no more than all of it can go: 2,000 USDH of a trade on $995.
  it('the loss itself is in dollars too, and ends at the money of its list', () => {
    const small = trade({ size: '2', value: '200' });
    for (const said of [line, search, walk]) {
      expect([low, high].map((a) => said(a, small, '0.45'))).toEqual(['89.55', '90.45']);
      expect([low, high].map((a) => said(a, trade({ marginMode: 'cross' }), '0.9'))).toEqual(['995', '1005']);
    }
  });

  it('is said by nobody at no known rate', () => {
    for (const marginMode of ['isolated', 'cross'] as const) {
      expect(line(unknown, trade({ marginMode }), '0.5')).toBe('0');
      for (const said of [search, walk]) expect(said(unknown, trade({ marginMode }), '0.5')).toBeNull();
    }
  });
});

describe('the review of such a market', () => {
  /** The exchange of the other order tests, where BTC counts in USDH and each list has money of its own. */
  const seal = async (draft: Draft, rate: Dec | null, open = false) => {
    const x = exchange();
    if (open) x.place({ symbol: 'BTC-PERP', side: 'buy', price: '50000', amount: '0.1' });
    if (open) x.priceTo('BTC-PERP', '50000');
    const venue: VenueApi = x.asked.venue;
    const usdh = { known: true, value: { name: 'TEST', collateralAsset: 'USDH', marginMode: 'cross' } } as const;
    const there: VenueApi = {
      ...venue,
      async markets(...ask) {
        const now = await venue.markets(...ask);
        if (!now.ok) return now;
        const value = now.data.value.map((one) => (one.symbol === 'BTC-PERP' ? { ...one, marginAccount: usdh } : one));
        return { ...now, data: { ...now.data, value } };
      },
      async accountSummary(...ask) {
        const now = await venue.accountSummary(...ask);
        return now.ok ? { ...now, data: { ...now.data, value: { ...now.data.value, asset: 'USDC-PERP' as VenueWithdrawalAsset } } } : now;
      },
    };
    const sealed = await x.tab({ venue: () => there, rate: () => rate }).review(draft);
    if ('refused' in sealed) throw new Error(sealed.words);
    return sealed;
  };
  const buy: Draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.1' },
    kind: 'limit',
    price: '40000',
    stop: '39000',
    target: 'none',
  };

  // Catches: 4,000 USDH written as $4,000.00 beside an account in dollars.
  it('shows 4,000 of them as $3,980 and $4,020, sends the same size, and names the coin in its sentence', async () => {
    const [usual, less, more] = [await seal(buy, '1'), await seal(buy, '0.995'), await seal(buy, '1.005')];
    expect([usual, less, more].map(({ preview }) => preview.value)).toEqual(['4000', '3980', '4020']);
    expect([usual, less, more].map(({ preview }) => preview.before.equity)).toEqual(['100000', '99500', '100500']);
    for (const { preview, words } of [less, more]) {
      expect([preview.size, preview.price]).toEqual([usual.preview.size, usual.preview.price]);
      expect(words).toBe(usual.words);
      expect(words).toMatch(/ USDH/);
      expect(words).not.toMatch(/USDC/);
    }
  });

  it('has no dollar figure at no known rate', async () => {
    const { preview, words } = await seal(buy, null);
    expect([preview.value, preview.margin, preview.fee, preview.ifStop, preview.before.equity, preview.after.free]).toEqual(
      Array(6).fill(null),
    );
    expect([preview.size, preview.price]).toEqual(['0.1', '40000']);
    expect(words).toMatch(/ USDH/);
  });

  it('closing everything adds up dollars, not two kinds of them', async () => {
    const all: Draft = { do: 'close all' };
    const [usual, less, blind] = [await seal(all, '1', true), await seal(all, '0.995', true), await seal(all, null, true)];
    // 0.1 at the best bid of 49,999, and 4,999.9 × 0.995
    expect([usual, less, blind].map(({ preview }) => preview.value)).toEqual(['4999.9', '4974.9005', null]);
    expect(blind.words).toContain("can't be worked out");
  });
});
