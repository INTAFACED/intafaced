import { describe, expect, it } from 'vitest';
import { dec } from '../../../data/decimal';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import { followedStop, hurtFixture, stopOrder, waitingOrder } from '../../../features/trade/risk/__fixtures__/hurt-fixture';
import type { VenuePosition } from '../../../features/trade/venue-api';
import type { Draft, Preview } from '../../plug';
import { dangersAfter, dangersOf, leavingOf, type Around } from './dangers';
import { supposed } from './suppose';

const position = (more: Partial<VenuePosition> = {}): VenuePosition => ({
  symbol: 'BTC-PERP',
  side: 'long',
  size: '1',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'isolated',
  margin: '10',
  leverageBps: 100_000,
  liquidationPrice: { known: true, value: '91' },
  ...more,
});
const listed = (symbol: string): NonNullable<HurtAccount['markets']>[number] => ({
  ...hurtFixture('isolated').markets!.find((one) => one.symbol === 'ETH-PERP')!,
  symbol,
  tickSize: '0.1',
  priceSignificantFigures: null,
  mark: { known: true, value: '100' },
});
const own = (positions: VenuePosition[], more: Partial<HurtAccount> = {}): HurtAccount => ({
  positions,
  orders: [],
  protections: [],
  markets: [listed('BTC-PERP'), listed('ETH-PERP')],
  mode: 'unified',
  crossAvailable: null,
  ...more,
});
/** Leaving costs 5 hundredths of a percent, and the account is worth 1,000. */
const around = (account: HurtAccount, more: Partial<Around> = {}): Around => ({
  account,
  fills: [],
  equity: dec('1000'),
  atStop: () => null,
  leaveBps: () => dec('5'),
  closed: () => null,
  silent: () => false,
  funding: () => null,
  now: Date.parse('2026-12-23T12:00:00Z'),
  ...more,
});
const stop = (price: string, remaining = '1', type?: string) => stopOrder('BTC-PERP', 'sell', price, remaining, type);
const said = (account: HurtAccount, more?: Partial<Around>) => dangersOf(around(account, more));

// Catches: "you are protected" where nothing would close the trade before the exchange does, or a loss said smaller than it is.
describe('what can hurt', () => {
  it('a trade without a stop costs all of its margin at its liquidation, and the stop that helps is one press away', () => {
    // From 100 to 91 is 9 %. Its own margin of 10 is all that is lost, 1 % of 1,000. The stop on offer lies 3 % away.
    expect(said(own([position()]))).toEqual([
      {
        kind: 'no stop',
        market: 'BTC-PERP',
        words: 'BTC has no stop. 9% lower · Liquidation: ≈−$10.00, 1% of equity.',
        cost: '10',
        fix: { do: 'protect', market: 'BTC-PERP', stop: '97', target: 'keep' },
      },
    ]);
  });

  it('a short goes the other way', () => {
    const short = position({ side: 'short', liquidationPrice: { known: true, value: '108' } });
    // half way to 108 is 4 %, so the usual 3 % stays: 103
    expect(said(own([short]))[0]).toMatchObject({ words: expect.stringMatching(/^BTC has no stop\. 8% higher/), fix: { stop: '103' } });
  });

  it('a stop that counts says what it costs, its fee included', () => {
    // 5 from 100 to 95, and 95 × 0.0005 = 0.0475 for leaving
    const [near, at] = said(own([position()], { orders: [stop('95')] }));
    expect(near).toMatchObject({ kind: 'near liquidation', cost: '10', fix: { do: 'close', share: '0.5' } });
    expect(at).toEqual({
      kind: 'stop',
      market: 'BTC-PERP',
      words: 'BTC 5% lower: ≈−$5.05, 0.5% of equity if it fills at the stop. What it cost so far isn’t in this.',
      cost: '5.0475',
      fix: null,
    });
    // The trade's own row knows what it paid before: then this is the same figure.
    expect(said(own([position()], { orders: [stop('95')] }), { atStop: () => dec('-5.4')! })[1]).toMatchObject({
      words: 'BTC 5% lower: ≈−$5.40, 0.5% of equity if it fills at the stop.',
      cost: '5.4',
    });
  });

  it('of two stops the nearer one closes its part first, whichever the exchange lists first', () => {
    // 0.6 at 95 is −3 and 0.0285 for leaving, the 0.4 that is left at 93 is −2.8 and 0.0186
    const listed = [stop('93'), { ...stop('95', '0.6'), venueOrderId: '2', venueClientOrderId: 'c2' }];
    expect(said(own([position()], { orders: listed }))[1]).toMatchObject({
      words: expect.stringMatching(/^BTC 5% lower: ≈−\$5\.85, 0\.6% of equity/),
      cost: '5.8471',
    });
  });

  it.each([
    ['after the liquidation', [stop('90')], [], 'late stop', 'Your BTC stop at 90 comes after the liquidation. '],
    ['a limit order', [stop('95', '1', 'limit')], [], 'no stop', 'Your BTC stop at 95 is a limit order, so a fast move can jump over it. '],
    [
      'on our server',
      [],
      [followedStop({ symbol: 'BTC-PERP', side: 'sell', triggerPrice: '95', quantity: '1' })],
      'no stop',
      'Your BTC stop at 95 waits on our server and not at the exchange. ',
    ],
    ['for a part', [stop('95', '0.4')], [], 'no stop', 'The stop on BTC covers 0.4 of 1. '],
  ])('a stop %s is no protection', (_name, orders, protections, kind, why) => {
    const [first, ...rest] = said(own([position()], { orders, protections }));
    expect(first).toMatchObject({ kind, cost: '10', words: `${why}9% lower · Liquidation: ≈−$10.00, 1% of equity.` });
    expect(rest).toEqual([]);
  });

  it('what nobody can tell has no cost, and is never a zero', () => {
    const blind = own([position({ liquidationPrice: { known: false } })], { markets: null });
    expect(said(blind)).toEqual([
      {
        kind: 'no stop',
        market: 'BTC-PERP',
        words: 'BTC has no stop. What that can cost can’t be worked out right now. Its liquidation price isn’t known right now.',
        cost: null,
        fix: null,
      },
    ]);
    // no rate for leaving: the stop is there, its cost isn't said
    expect(said(own([position()], { orders: [stop('95')] }), { leaveBps: () => null })[1]).toMatchObject({ kind: 'stop', cost: null });
    // an equity that wasn't read is no share of anything
    expect(said(own([position()]), { equity: null })[0]?.words).toBe('BTC has no stop. 9% lower · Liquidation: ≈−$10.00.');
  });

  it('proposes nothing while the last order has no answer or the market takes none', () => {
    expect(said(own([position()]), { silent: () => true })[0]?.fix).toBeNull();
    const shut = said(own([position()]), { closed: () => 'Trading is paused.' });
    expect(shut.map(({ kind, fix }) => [kind, fix])).toEqual([
      ['no stop', null],
      ['closed market', null],
    ]);
    expect(shut[1]?.words).toBe('BTC takes no orders now: trading is paused. You can’t get out until it opens.');
  });

  it('says what a market move does to everything, and what a jump past a stop costs', () => {
    // Two longs of 1 at 100 that can't be liquidated, on 100 of equity: 20 % lower is 40 of it.
    const two = [position(), position({ symbol: 'ETH-PERP' })].map((one) => ({
      ...one,
      margin: '100',
      liquidationPrice: { known: false, none: true } as const,
    }));
    expect(said(own(two), { equity: dec('100') }).find((one) => one.market === null)).toMatchObject({
      kind: 'crash',
      words: 'Everything 20% lower: ≈−$40.00, 40% of equity, stops included.',
      cost: '40',
    });
    const closes = { closesAt: '2026-12-24T18:00:00Z', reopensAt: '2026-12-28T01:05:00Z', bandBps: 500, bandMoves: 0 };
    const stock = listed('BTC-PERP');
    const session = { known: true as const, value: { ...(stock.session.known ? stock.session.value : ({} as never)), longClose: closes } };
    const over = own([position({ margin: '50', liquidationPrice: { known: true, value: '50.5' } })], {
      orders: [stop('97')],
      markets: [{ ...stock, session }],
    });
    // the stop lies 3 % away, a jump of 5 % goes past it: 5 of 1,000
    expect(said(over).find((one) => one.kind === 'weekend')).toMatchObject({ cost: '5', fix: { do: 'close', share: '0.5' } });
  });

  it('funding that eats a trade is worst for the side that pays it', () => {
    // 100 × 0.0005 an hour is 1.2 a day, more than a hundredth of the 10 behind it
    const paying = { funding: () => ({ rate: '0.0005', everyHours: 1, next: 0 }) };
    expect(said(own([position()]), paying).find((one) => one.kind === 'funding')).toMatchObject({ cost: '1.2' });
    const short = position({ side: 'short', liquidationPrice: { known: true, value: '109' } });
    expect(said(own([short]), paying).some((one) => one.kind === 'funding')).toBe(false);
  });
});

describe('with the trade that is being drafted', () => {
  const draft: Extract<Draft, { do: 'open' }> = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '1' },
    kind: 'market',
    stop: '95',
    target: 'none',
  };
  const nobody = { equity: null, free: null, marginUsed: null };
  const then: Preview = {
    problems: [],
    size: '1',
    value: '100',
    margin: '10',
    price: '100',
    slippage: null,
    worst: '101',
    fee: '0.05',
    liquidation: { before: null, after: '91' },
    ifStop: null,
    ifTarget: null,
    before: nobody,
    after: nobody,
  };
  const set = { leverageBps: 100_000, marginMode: 'isolated' as const };

  // Catches: a stop on the new part shown as if it protected what was open before.
  it('its stop covers only what it adds', () => {
    const now = own([position()]);
    const after = supposed(now, draft, then, set)!;
    expect(after.positions[0]).toMatchObject({ size: '2', entryPrice: '100', margin: '20' });
    const [first] = dangersAfter(around(now), after, 'BTC-PERP');
    expect(first).toMatchObject({ kind: 'no stop', draft: true, cost: '20', fix: null });
    expect(first?.words).toBe('With this trade: The stop on BTC covers 1 of 2. 9% lower · Liquidation: ≈−$20.00, 2% of equity.');
  });

  it('is nothing while the review stops it, its leverage isn’t read, or it goes against what is held', () => {
    const now = own([position()]);
    expect(supposed(now, draft, { ...then, problems: [{ field: 'size', words: '', weight: 'stops' }] }, set)).toBeNull();
    expect(supposed(own([]), draft, then, null)).toBeNull();
    expect(supposed(now, { ...draft, side: 'short' }, then, set)).toBeNull();
  });
});

// Catches: somebody who closes the last page and believes a stop stays that isn't there.
describe('what stays when the last page closes', () => {
  it('counts only what stands at the exchange', () => {
    const now = own([position(), position({ symbol: 'ETH-PERP' })], {
      orders: [stop('95'), waitingOrder({ symbol: 'SOL-PERP', side: 'buy' })],
      protections: [followedStop({ symbol: 'ETH-PERP', side: 'sell', triggerPrice: '95', quantity: '1' })],
    });
    expect(leavingOf(around(now))).toEqual({
      words: '1 stop and 1 order stay at the exchange. ETH has no stop you can count on.',
      stays: { stops: 1, targets: 0, orders: 1 },
      ends: 0,
      bare: ['ETH-PERP'],
      fix: { do: 'protect', market: 'ETH-PERP', stop: '97', target: 'keep' },
    });
  });
});
