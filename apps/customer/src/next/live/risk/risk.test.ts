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
  it('of two stops the nearer one closes its part first, whichever the exchange lists first', () => {
    // 0.6 at 95 is −3 and 0.0285 for leaving, the 0.4 that is left at 93 is −2.8 and 0.0186
    const listed = [stop('93'), { ...stop('95', '0.6'), venueOrderId: '2', venueClientOrderId: 'c2' }];
    expect(said(own([position()], { orders: listed }))[1]).toMatchObject({
      words: expect.stringMatching(/^BTC 5% lower: ≈−\$5\.85, 0\.6% of equity/),
      cost: '5.8471',
    });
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
