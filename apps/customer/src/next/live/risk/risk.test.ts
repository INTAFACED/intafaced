import { describe, expect, it } from 'vitest';
import { dec, ZERO } from '../../../data/decimal';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import { followedStop, hurtFixture, stopOrder, waitingOrder } from '../../../features/trade/risk/__fixtures__/hurt-fixture';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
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

  // Catches: "a rise of 223.4% to the stop costs $120,700" for a trade that is $69,646 ahead: from now the move costs $190,209, and that is what is at risk.
  it('counts a stop from the price of now, and says by its name what the whole trade then made', () => {
    const near = position({
      symbol: 'NEAR-PERP',
      side: 'short',
      size: '38000',
      entryPrice: '4.0732852631',
      markPrice: '2.2405',
      liquidationPrice: { known: true, value: '9.5' },
    });
    const orders = [stopOrder('NEAR-PERP', 'buy', '7.246', '38000')];
    const whole = (made: string) =>
      said(own([near], { orders, markets: [listed('NEAR-PERP')] }), {
        equity: dec('933166.924943'),
        leaveBps: () => ZERO,
        atStop: () => dec(made),
      }).find((one) => one.kind === 'stop');
    expect(whole('-120700.24')).toMatchObject({
      cost: '190209',
      when: 'from now, if it rises 223.4%',
      words: 'NEAR 223.4% higher: ≈−$190,209, 20% of equity from now if it fills at the stop. From its entry it then lost ≈$120,701.',
    });
    expect(whole('500')?.words).toMatch(/ From its entry it then made ≈\$500\.00\.$/);
  });

  it('what nobody can tell has no cost, and is never a zero', () => {
    const blind = own([position({ liquidationPrice: { known: false } })], { markets: null });
    expect(said(blind)).toEqual([
      {
        kind: 'no stop',
        market: 'BTC-PERP',
        words: 'BTC has no stop. What that can cost can’t be worked out right now. Its liquidation price isn’t known right now.',
        cost: null,
        title: 'BTC has no stop',
        when: 'if it falls 10%',
        fix: null,
      },
    ]);
    // no rate for leaving: the stop is there, its cost isn't said
    expect(said(own([position()], { orders: [stop('95')] }), { leaveBps: () => null })[1]).toMatchObject({ kind: 'stop', cost: null });
    // Catches: "You can leave it alone" until the fee was read, over a stop that costs a third of the account (seen on the beta).
    const large = own([position({ size: '100' })], { orders: [stop('97', '100')] });
    expect(said(large, { leaveBps: () => null }).find((one) => one.kind === 'stop')).toMatchObject({
      cost: null,
      fix: { do: 'close', share: '0.5' },
    });
    // an equity that wasn't read is no share of anything
    expect(said(own([position()]), { equity: null })[0]?.words).toBe(
      'BTC has no stop. 9% lower · Liquidation: ≈−$9.00 by its price, at worst ≈−$10.00.',
    );
  });

  // Catches: "up to $4,094" under a trade that loses twice that when the price goes to nothing, and "no stop" for one that a stop covers in part.
  it('names the move behind each figure, and the part that no stop covers', () => {
    const short = (one: ReturnType<typeof said>[number] | undefined) => [one?.title, one?.cost, one?.when];
    const far = { liquidationPrice: { known: false, none: true } } as const;
    expect(short(said(own([position(far)]))[0])).toEqual(['BTC has no stop', '50', 'if it falls 50%']);
    expect(short(said(own([position({ ...far, side: 'short' })]))[0])).toEqual(['BTC has no stop', '50', 'if it rises 50%']);
    // Catches: the 10 that a liquidation can take at worst under the same words as the 9 that the trade's own page says for that price.
    expect(short(said(own([position()]))[0])).toEqual(['BTC has no stop', '10', 'at worst, if it falls 9%']);
    // of 1, 0.4 is sold at 95 and makes −2; the 0.6 that is left goes on to 50 and makes −30
    const inPart = said(own([position(far)], { orders: [stop('95', '0.4')] }))[0];
    expect(short(inPart)).toEqual(['BTC: 0.6 of 1 has no stop', '32', 'if it falls 50%']);
    expect(inPart?.words).toBe('The stop on BTC covers 0.4 of 1. 50% lower: ≈−$32.00, 3.2% of equity, if that stop fills.');
    // Catches: a repair of a part that asks for another price, or for a second stop beside the first.
    expect(inPart?.fix).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '95', target: 'keep' });
    // its stops stand at two prices: neither of them is the one for all of it
    const two = [stop('95', '0.4'), { ...stop('93', '0.2'), venueOrderId: '2', venueClientOrderId: 'c2' }];
    expect(said(own([position(far)], { orders: two }))[0]?.fix).toMatchObject({ stop: '97' });
    // it is there, and it is the exchange that is met first
    expect(short(said(own([position()], { orders: [stop('90')] }))[0])).toEqual([
      'BTC: the stop comes too late',
      '10',
      'at worst, if it falls 9%',
    ]);
    expect(short(said(own([position()], { orders: [stop('95')] }))[0])).toEqual([
      'BTC is 9% from liquidation',
      '10',
      'at worst there, without its stop',
    ]);
  });

  // Catches: "BTC has no stop" and "Set stop" while the exchange still sells the rest of the stop that fired (seen by a trader on 24 Dec 2026).
  it('says of a stop that fired and only half filled what is sold and what is still being sold, until the exchange gives up on it', () => {
    const half = position({ size: '0.0094' });
    const fired = (more: Partial<VenueOrder> = {}): VenueOrder => ({
      ...stop('98000', '0.0094'),
      amount: '0.0188',
      filled: '0.0094',
      status: 'partially_filled',
      trigger: { ...stop('98000').trigger!, state: 'triggered' },
      ...more,
    });
    const first = (orders: VenueOrder[], one = half) => said(own([one], { orders }))[0];
    expect(first([fired()])).toMatchObject({
      kind: 'stop fired',
      title: 'BTC stop fired, still selling 0.0094',
      words: expect.stringMatching(
        /^Your BTC stop at 98,000 fired\. 0\.0094 is sold, and 0\.0094 is still being sold, at no guaranteed price\. 9% lower · Liquidation: ≈−\$/,
      ),
      fix: null,
    });
    // nothing of it filled yet; and a short buys back
    expect(first([fired({ filled: '0', remaining: '0.0188' })])?.words).toMatch(/fired\. 0\.0094 is still being sold, at no/);
    const back = { ...half, side: 'short', liquidationPrice: { known: true, value: '109' } } as const;
    expect(first([fired({ side: 'buy' })], back)?.title).toBe('BTC stop fired, still buying back 0.0094');
    expect(
      leavingOf({ account: own([half], { orders: [fired()] }), equity: dec('1000'), fills: [], closed: () => null, silent: () => false }),
    ).toMatchObject({
      words: 'Nothing of yours waits at the exchange. The stop on BTC fired, and 0.0094 is still being sold.',
      fix: null,
    });
    // the rest expired or was cancelled: now it has none
    for (const orders of [[], [fired({ status: 'cancelled' })], [fired({ status: 'expired' })]])
      expect(first(orders)).toMatchObject({ kind: 'no stop', title: 'BTC has no stop' });
  });

  // Catches: "BTC: a large loss at its stop" about the very stop the app had proposed a minute earlier (seen by a trader on 24 Dec 2026).
  it('never warns about the stop it proposed: a trade that is large for the account gets a closer one', () => {
    const far = { liquidationPrice: { known: false, none: true } } as const;
    for (const side of ['long', 'short'] as const)
      for (const [size, away] of [
        ['20', 3],
        ['50', 1],
        ['100', 0.5],
        ['300', 0.15],
      ] as const) {
        const one = position({ ...far, side, size });
        const fix = said(own([one]))[0]?.fix;
        const at = String(side === 'long' ? 100 - away : 100 + away);
        // on the market's step of 0.1, so 99.85 is offered at 99.8
        const step = String(Math.floor(Number(at) * 10) / 10);
        expect(fix).toEqual({ do: 'protect', market: 'BTC-PERP', stop: step, target: 'keep' });
        const taken = stopOrder('BTC-PERP', side === 'long' ? 'sell' : 'buy', step, size);
        const then = said(own([one], { orders: [taken] })).find((x) => x.kind === 'stop');
        expect(then).toMatchObject({ title: 'BTC: what its stop costs', fix: null });
      }
    // and a stop that he put farther away himself is still told
    const wide = said(own([position({ ...far, size: '50' })], { orders: [stop('97', '50')] })).find((x) => x.kind === 'stop');
    expect(wide).toMatchObject({ title: 'BTC: a large loss at its stop', fix: { do: 'close', share: '0.5' } });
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

  it('recomputes accurately when marks or stops change across ticks', () => {
    const first = own([position({ markPrice: '100', liquidationPrice: { known: true, value: '91' } })]);
    expect(said(first)[0]).toMatchObject({ kind: 'no stop', cost: '10' });
    const withStop = { ...first, orders: [stop('95')] };
    expect(said(withStop).map((x) => x.kind)).toEqual(['near liquidation', 'stop']);
    const moved = own([position({ markPrice: '120', margin: '10', unrealisedPnl: '20', liquidationPrice: { known: true, value: '91' } })]);
    expect(said(moved)[0]).toMatchObject({ kind: 'no stop', cost: '30' });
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
    // the part with the stop loses 5 there, and the other one all of its 10
    expect(first).toMatchObject({ kind: 'no stop', draft: true, cost: '15', title: 'BTC: 1 of 2 has no stop', fix: null });
    expect(first?.words).toBe(
      'With this trade: The stop on BTC covers 1 of 2. 9% lower · Liquidation: ≈−$14.00 by its price, at worst ≈−$15.00, 1.5% of equity, if that stop fills.',
    );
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

  it('says how much of a trade its stop leaves open, and offers the same stop for all of it', () => {
    expect(leavingOf(around(own([position()], { orders: [stop('95', '0.06')] })))).toMatchObject({
      words: '1 stop stays at the exchange. The stop on BTC covers only 0.06 of 1.',
      bare: ['BTC-PERP'],
      fix: { do: 'protect', market: 'BTC-PERP', stop: '95', target: 'keep' },
    });
  });
});
