import { describe, expect, it } from 'vitest';
import { dec, ZERO } from '../../../data/decimal';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import { followedStop, hurtFixture, stopOrder, waitingOrder } from '../../../features/trade/risk/__fixtures__/hurt-fixture';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import type { Draft, Known, Preview } from '../../plug';
import type { Gap, Place } from '../../plug/money';
import type { Have } from '../money/have';
import { billDangersOf, dangersAfter, dangersOf, leavingOf, type Around } from './dangers';
import { assessLiveDraft, buildImpactAccount, openOrdersMarginHoldOf, safeOutsideCashFromHave, safeOutsideCashOf } from './impact-adapter';
import { assessDraftImpact, type ImpactAccount, type ImpactDraft } from './draft-impact';
import { supposed } from './suppose';

const partial = <T>(some: Partial<T>): T => some as T;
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
      words: 'NEAR 223.4% higher: ≈−$190,209, 20% of equity from now if it fills at the stop loss. From its entry it then lost ≈$120,701.',
    });
    expect(whole('500')?.words).toMatch(/ From its entry it then made ≈\$500\.00\.$/);
  });

  it('what nobody can tell has no cost, and is never a zero', () => {
    const blind = own([position({ liquidationPrice: { known: false } })], { markets: null });
    expect(said(blind)).toEqual([
      {
        kind: 'no stop',
        market: 'BTC-PERP',
        words: 'BTC has no stop loss. What that can cost can’t be worked out right now. Its liquidation price isn’t known right now.',
        cost: null,
        title: 'BTC has no stop loss',
        when: 'if it falls 10%',
        move: '-0.1',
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
      'BTC has no stop loss. 9% lower · Liquidation: ≈−$9.00 by its price, at worst ≈−$10.00.',
    );
  });

  // Catches: the only line that says a liquidation can’t be ruled out going away because nobody could read what the account is worth.
  it('says what a fall of everything does, also where the account’s worth isn’t known', () => {
    const crash = (account: HurtAccount) => said(account, { equity: null }).filter((one) => ['crash', 'one way'].includes(one.kind));
    const both = (more: Partial<VenuePosition>) => [position(more), position({ ...more, symbol: 'ETH-PERP' })];
    const blind = own(both({ marginMode: 'cross' }), { mode: null, markets: null });
    expect(crash(blind)).toMatchObject([
      { cost: null, words: 'Everything 20% lower: what that costs can’t be worked out right now, and a liquidation can’t be ruled out.' },
    ]);
    // each has $10 of its own behind it: that much is known, and it is no share of anything
    expect(crash(own(both({})))).toMatchObject([{ cost: '20', words: 'Everything 20% lower: at worst ≈−$20.00. That liquidates you.' }]);
    // nothing is closed there: whether it is much for this account, nobody knows
    expect(crash(own(both({ liquidationPrice: { known: false, none: true }, margin: '100', leverageBps: 10_000 })))).toEqual([]);
  });

  // Catches: "up to $4,094" under a trade that loses twice that when the price goes to nothing, and "no stop" for one that a stop covers in part.
  it('names the move behind each figure, and the part that no stop covers', () => {
    const short = (one: ReturnType<typeof said>[number] | undefined) => [one?.title, one?.cost, one?.when];
    const far = { liquidationPrice: { known: false, none: true } } as const;
    expect(short(said(own([position(far)]))[0])).toEqual(['BTC has no stop loss', '50', 'if it falls 50%']);
    expect(short(said(own([position({ ...far, side: 'short' })]))[0])).toEqual(['BTC has no stop loss', '50', 'if it rises 50%']);
    // Catches: the 10 that a liquidation can take at worst under the same words as the 9 that the trade's own page says for that price.
    expect(short(said(own([position()]))[0])).toEqual(['BTC has no stop loss', '10', 'at worst, if it falls 9%']);
    // of 1, 0.4 is sold at 95 and makes −2; the 0.6 that is left goes on to 50 and makes −30
    const inPart = said(own([position(far)], { orders: [stop('95', '0.4')] }))[0];
    expect(short(inPart)).toEqual(['BTC: 0.6 of 1 has no stop loss', '32', 'if it falls 50%']);
    expect(inPart?.words).toBe('The stop loss on BTC covers 0.4 of 1. 50% lower: ≈−$32.00, 3.2% of equity, if that stop loss fills.');
    // Catches: a repair of a part that asks for another price, or for a second stop beside the first.
    expect(inPart?.fix).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '95', target: 'keep' });
    // its stops stand at two prices: neither of them is the one for all of it
    const two = [stop('95', '0.4'), { ...stop('93', '0.2'), venueOrderId: '2', venueClientOrderId: 'c2' }];
    expect(said(own([position(far)], { orders: two }))[0]?.fix).toMatchObject({ stop: '97' });
    // Catches: a stop that comes too late answered with one right beside the price, which the next minute sets off. It moves only as far as it must.
    expect(said(own([position()], { orders: [stop('90')] }))[0]?.fix).toEqual({
      do: 'protect',
      market: 'BTC-PERP',
      // 0.75% ahead of 91, on the market's step
      stop: '91.7',
      target: 'keep',
    });
    // it is there, and it is the exchange that is met first
    expect(short(said(own([position()], { orders: [stop('90')] }))[0])).toEqual([
      'BTC: the stop loss comes too late',
      '10',
      'at worst, if it falls 9%',
    ]);
    expect(short(said(own([position()], { orders: [stop('95')] }))[0])).toEqual([
      'BTC is 9% from liquidation',
      '10',
      'at worst there, without its stop loss',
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
      title: 'BTC stop loss fired, still selling 0.0094',
      words: expect.stringMatching(
        /^Your BTC stop loss at 98,000 fired\. 0\.0094 is sold, and 0\.0094 is still being sold, at no guaranteed price\. 9% lower · Liquidation: ≈−\$/,
      ),
      fix: null,
    });
    // nothing of it filled yet; and a short buys back
    expect(first([fired({ filled: '0', remaining: '0.0188' })])?.words).toMatch(/fired\. 0\.0094 is still being sold, at no/);
    const back = { ...half, side: 'short', liquidationPrice: { known: true, value: '109' } } as const;
    expect(first([fired({ side: 'buy' })], back)?.title).toBe('BTC stop loss fired, still buying back 0.0094');
    expect(
      leavingOf({ account: own([half], { orders: [fired()] }), equity: dec('1000'), fills: [], closed: () => null, silent: () => false }),
    ).toMatchObject({
      words: 'No open orders at the exchange. The stop loss on BTC fired, and 0.0094 is still being sold.',
      fix: null,
    });
    // the rest expired or was cancelled: now it has none
    for (const orders of [[], [fired({ status: 'cancelled' })], [fired({ status: 'expired' })]])
      expect(first(orders)).toMatchObject({ kind: 'no stop', title: 'BTC has no stop loss' });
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
        expect(then).toMatchObject({ title: `BTC: what its stop loss costs`, fix: null });
      }
    // and a stop that he put farther away himself is still told
    const wide = said(own([position({ ...far, size: '50' })], { orders: [stop('97', '50')] })).find((x) => x.kind === 'stop');
    expect(wide).toMatchObject({ title: 'BTC: a large loss at its stop loss', fix: { do: 'close', share: '0.5' } });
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
    expect(first).toMatchObject({ kind: 'no stop', draft: true, cost: '15', title: 'BTC: 1 of 2 has no stop loss', fix: null });
    expect(first?.words).toBe(
      'With this trade: The stop loss on BTC covers 1 of 2. 9% lower · Liquidation: ≈−$14.00 by its price, at worst ≈−$15.00, 1.5% of equity, if that stop loss fills.',
    );
  });

  it('is nothing while the review stops it, its leverage isn’t read, or it goes against what is held', () => {
    const now = own([position()]);
    expect(supposed(now, draft, { ...then, problems: [{ field: 'size', words: '', weight: 'stops' }] }, set)).toBeNull();
    expect(supposed(own([]), draft, then, null)).toBeNull();
    expect(supposed(now, { ...draft, side: 'short' }, then, set)).toBeNull();
  });

  it('recomputes real post-draft liquidation prices and warnings for other cross-margin trades, plus breached bills', () => {
    // ETH long 10 @ 3000 ($30k, 20x/2.5% MM=$750) in a $5,500 cross pool -> crossAvailable = 4750, ETH liq before ≈ 2512.9 (below 2600 stop -> safe).
    const ethMkt = { ...listed('ETH-PERP'), mark: { known: true as const, value: '3000' } };
    const btcMkt = { ...listed('BTC-PERP'), mark: { known: true as const, value: '90000' } };
    const eth = position({
      symbol: 'ETH-PERP',
      side: 'long',
      size: '10',
      entryPrice: '3000',
      markPrice: '3000',
      marginMode: 'cross',
      margin: '3000',
      leverageBps: 100_000,
      liquidationPrice: { known: true, value: '2512.9' },
    });
    const ethStop = stopOrder('ETH-PERP', 'sell', '2600', '10');
    const now = own([eth], {
      orders: [ethStop],
      markets: [btcMkt, ethMkt],
      mode: 'unified',
      crossAvailable: '4750',
    });
    const btcDraft: Extract<Draft, { do: 'open' }> = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '1.2' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    };
    const btcPreview: Preview = {
      ...then,
      size: '1.2',
      value: '108000',
      margin: '5400',
      price: '90000',
      fee: '48.6',
      liquidation: { before: null, after: '88000' },
    };
    const crossSet = { leverageBps: 200_000, marginMode: 'cross' as const };
    const after = supposed(now, btcDraft, btcPreview, crossSet)!;
    const ethAfter = after.positions.find((p) => p.symbol === 'ETH-PERP')!;

    // Other cross-margin trade gets a real projected liquidation price (no longer wiped to unknown!), moved past its $2,600 stop.
    expect(ethAfter.liquidationPrice.known).toBe(true);
    expect(Number(ethAfter.liquidationPrice.known ? ethAfter.liquidationPrice.value : '0')).toBeGreaterThan(2600);
    expect(after.crossAvailable).not.toBeNull();

    // dangersAfter updates ETH's warning (late stop) instead of keeping its old safe status, and adds breached bills.
    const venueMkt = (symbol: string, mark: string, maxLevBps: number, rate: string) => ({
      symbol,
      kind: 'perpetual' as const,
      quoteAsset: 'USDC',
      mark: { known: true as const, value: mark },
      funding: { known: true as const, value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: '2026-12-25T13:00:00Z' } },
      tickSize: '0.1',
      lotSize: '0.001',
      minOrderNotional: '10',
      maxLeverageBps: maxLevBps,
      takerFeeBps: { known: true as const, value: '4.5' },
      makerFeeBps: { known: true as const, value: '1.5' },
      listedBy: { known: true as const, value: { kind: 'venue' as const, name: 'Hyperliquid' } },
      marginAccount: { known: true as const, value: { name: 'main', collateralAsset: 'USDC', marginMode: 'cross' as const } },
      marginTiers: {
        known: true as const,
        value: [{ fromNotional: '0', maxLeverageBps: maxLevBps, maintenanceRate: rate, maintenanceDeduction: '0' }],
      },
    });
    const impact = assessLiveDraft(
      {
        account: now,
        venueMarkets: [venueMkt('BTC-PERP', '90000', 200_000, '0.025'), venueMkt('ETH-PERP', '3000', 200_000, '0.025')],
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        bills: [{ id: 'rent', name: 'Rent on the 1st', amount: '2000', dueDays: 3 }],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      btcDraft,
      btcPreview,
      crossSet,
    );
    expect(impact?.status).toBe('danger');
    expect(impact?.tradesInDanger.some((t) => t.market === 'ETH-PERP' && t.reasons.includes('stop_invalidated'))).toBe(true);
    expect(impact?.billsInDanger.some((b) => b.id === 'rent' && b.beforeLiquidation)).toBe(true);
    expect(impact?.smallestCut.is).toBe('cut');

    // When funding is unread (venueMarkets: null), ETH's known stop_invalidated danger is STILL surfaced (never masked!) while smallestCut stays unknown.
    const partialImpact = assessLiveDraft(
      {
        account: now,
        venueMarkets: null,
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        bills: [{ id: 'rent', name: 'Rent on the 1st', amount: '2000', dueDays: 3 }],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      btcDraft,
      btcPreview,
      crossSet,
    );
    expect(partialImpact?.status).toBe('danger');
    expect(partialImpact?.tradesInDanger.some((t) => t.market === 'ETH-PERP' && t.reasons.includes('stop_invalidated'))).toBe(true);
    expect(partialImpact?.smallestCut.is).toBe('unknown');

    const dangers = dangersAfter(around(now), after, 'BTC-PERP', impact);
    expect(dangers.some((d) => d.market === 'ETH-PERP' && d.kind === 'late stop' && d.draft === true)).toBe(true);
    expect(dangers.some((d) => d.kind === 'bill' && d.draft === true && d.words.includes('Rent on the 1st'))).toBe(true);
  });

  it('works out a market from what is known now: a new fee, a new price and the book of this trial are never answered from an earlier one', () => {
    const market = (symbol: string, mark: string) => ({
      symbol,
      kind: 'perpetual' as const,
      quoteAsset: 'USDC',
      mark: { known: true as const, value: mark },
      funding: { known: true as const, value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: '2026-12-25T13:00:00Z' } },
      tickSize: '0.1',
      lotSize: '0.001',
      minOrderNotional: '10',
      maxLeverageBps: 200_000,
      takerFeeBps: { known: true as const, value: '4.5' },
      makerFeeBps: { known: true as const, value: '1.5' },
      listedBy: { known: true as const, value: { kind: 'venue' as const, name: 'Hyperliquid' } },
      marginAccount: { known: true as const, value: { name: 'main', collateralAsset: 'USDC', marginMode: 'cross' as const } },
      marginTiers: {
        known: true as const,
        value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
      },
    });
    const [btc, eth, dearer] = [market('BTC-PERP', '90000'), market('ETH-PERP', '3000'), market('BTC-PERP', '91000')];
    const book = { bids: [{ price: '89999', size: '2' }], asks: [{ price: '90001', size: '3' }] };
    const account = own([]);
    const built = (more: Partial<Parameters<typeof buildImpactAccount>[0]>) =>
      buildImpactAccount({
        account,
        venueMarkets: [btc, eth],
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        bills: [],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
        ...more,
      }).markets;
    const of = (all: ReturnType<typeof built>, symbol: string) => all.find((one) => one.symbol === symbol)!;

    expect(of(built({}), 'BTC-PERP')).toMatchObject({ mark: '90000', takerFeeRate: '0.00045', book: null });
    const tried = built({ draftBook: book });
    expect(of(tried, 'BTC-PERP').book).toEqual(book);
    expect(of(tried, 'ETH-PERP').book).toBeNull();
    expect(of(built({ draftMarketId: 'ETH-PERP' }), 'BTC-PERP').book).toBeNull();
    expect(of(built({ platformFeeBps: '2.5' }), 'BTC-PERP')).toMatchObject({ takerFeeRate: '0.0007', makerFeeRate: '0.0004' });
    expect(of(built({}), 'BTC-PERP').takerFeeRate).toBe('0.00045');
    expect(of(built({ venueMarkets: [dearer, eth] }), 'BTC-PERP').mark).toBe('91000');
  });

  it('keeps outside cash and order holds honest when places are unread, stale, volatile, or have gaps', () => {
    const place = (where: Place['where'], mayLeave: string, more: Partial<Place> = {}): Place => ({
      where,
      name: where,
      keptBy: '',
      address: null,
      value: mayLeave,
      mayLeave,
      stuck: [],
      read: 'known',
      at: 0,
      ...more,
    });
    const gap = (id: string, where: Gap['where'], words: string, asset: string | null = null): Gap => ({
      id,
      where,
      words,
      asset,
      amount: null,
      since: 0,
    });
    expect(safeOutsideCashOf(null, null)).toBeNull();
    expect(safeOutsideCashOf([place('wallet', '500')], null)).toBeNull();
    expect(safeOutsideCashOf([place('wallet', '500')], [gap('leaves-wallet', 'wallet', 'Wallet unread')])).toBeNull();
    expect(safeOutsideCashOf([place('wallet', '500', { read: 'unknown' })], [])).toBeNull();
    expect(safeOutsideCashOf([place('wallet', '500', { read: 'old' })], [])).toBeNull();
    expect(safeOutsideCashOf([place('wallet', '500')], [gap('wallet-base', 'wallet', 'Base unread')])).toBeNull();
    expect(safeOutsideCashOf([place('trading', '800'), place('wallet', '300'), place('spending', '200')], [])).toBe('500');
    expect(
      openOrdersMarginHoldOf([place('trading', '800', { stuck: [{ why: 'orders', words: 'Open orders', amount: '600', until: null }] })]),
    ).toBe('600');
    expect(openOrdersMarginHoldOf([place('trading', '800', { read: 'unknown' })])).toBeNull();
    expect(openOrdersMarginHoldOf([place('trading', '800', { read: 'old' })])).toBeNull();

    // Unrounded cash-only outside cash from Have: keeps exact $0.996 (never rounds up to $1.00), excludes volatile ETH, ignores unpriced meme coin, rejects stale/old.
    const have = (over: Partial<Have> = {}): Extract<Known<Have>, { is: 'known' }> => ({
      is: 'known',
      at: 1000,
      value: {
        everything: '2500.996',
        places: [place('trading', '500'), place('wallet', '2000.996')],
        holdings: [
          { asset: 'USDC', name: 'USD Coin', amount: '0.996', price: '1', value: '0.996', change24h: '0', where: 'wallet' },
          { asset: 'ETH', name: 'Ethereum', amount: '1', price: '2000', value: '2000', change24h: '0', where: 'wallet' },
        ],
        gaps: [gap('price-wallet-MEME', 'wallet', 'MEME has no price', 'MEME')],
        flying: [],
        copied: false,
        ...over,
      },
    });
    expect(safeOutsideCashFromHave(have())).toBe('0.996');
    expect(safeOutsideCashFromHave({ is: 'old', at: 500, value: have().value })).toBeNull();
    expect(safeOutsideCashFromHave(have({ stands: { since: 500, without: ['wallet'], everything: null } }))).toBeNull();
    expect(safeOutsideCashFromHave(have({ gaps: [gap('wallet-base', 'wallet', 'Wallet unread')] }))).toBeNull();
  });

  it('catches resting limits, isolated contagion, platform fees, stop entries, and preserves known warnings on unknown projection', () => {
    const ethMkt = { ...listed('ETH-PERP'), mark: { known: true as const, value: '3000' } };
    const btcMkt = { ...listed('BTC-PERP'), mark: { known: true as const, value: '90000' } };
    const eth = position({
      symbol: 'ETH-PERP',
      side: 'long',
      size: '10',
      entryPrice: '3000',
      markPrice: '3000',
      marginMode: 'cross',
      margin: '3000',
      leverageBps: 100_000,
      liquidationPrice: { known: true, value: '2512.9' },
    });
    const ethStop = stopOrder('ETH-PERP', 'sell', '2600', '10');
    const now = own([eth], { orders: [ethStop], markets: [btcMkt, ethMkt], mode: 'unified', crossAvailable: '4750' });
    const venueMkt = (symbol: string, mark: string) => ({
      symbol,
      kind: 'perpetual' as const,
      quoteAsset: 'USDC',
      mark: { known: true as const, value: mark },
      funding: { known: true as const, value: { rate: '0', intervalSeconds: 3600, nextFundingAt: '2026-12-25T13:00:00Z' } },
      tickSize: '0.1',
      lotSize: '0.001',
      minOrderNotional: '10',
      maxLeverageBps: 200_000,
      takerFeeBps: { known: true as const, value: '4.5' },
      makerFeeBps: { known: true as const, value: '1.5' },
      listedBy: { known: true as const, value: { kind: 'venue' as const, name: 'Hyperliquid' } },
      marginAccount: { known: true as const, value: { name: 'main', collateralAsset: 'USDC', marginMode: 'cross' as const } },
      marginTiers: {
        known: true as const,
        value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
      },
    });
    const vMarkets = [venueMkt('BTC-PERP', '90000'), venueMkt('ETH-PERP', '3000')];

    // 1. Resting limit order at 89,900 catches ETH stop_invalidated and agrees with dangersAfter
    const restLimit: Extract<Draft, { do: 'open' }> = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '1.2' },
      kind: 'limit',
      price: '89900',
      stop: 'none',
      target: 'none',
    };
    const restPreview: Preview = { ...then, size: '1.2', value: '107880', margin: '5394', price: '89900', fee: '26.97' };
    const limitImpact = assessLiveDraft(
      {
        account: now,
        venueMarkets: vMarkets,
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        bills: [],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      restLimit,
      restPreview,
      { leverageBps: 200_000, marginMode: 'cross' },
    );
    expect(limitImpact?.status).toBe('danger');
    expect(limitImpact?.tradesInDanger.some((t) => t.market === 'ETH-PERP' && t.reasons.includes('stop_invalidated'))).toBe(true);

    // 2. Isolated draft drains shared USDC: both assessLiveDraft AND supposed()/dangersAfter move ETH past its 2,600 stop
    const isoDraft: Extract<Draft, { do: 'open' }> = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.5' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    };
    const isoPreview: Preview = { ...then, size: '0.5', value: '45000', margin: '2250', price: '90000', fee: '24.75' };
    const isoSet = { leverageBps: 200_000, marginMode: 'isolated' as const };
    const isoImpact = assessLiveDraft(
      {
        account: now,
        venueMarkets: vMarkets,
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        bills: [],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      isoDraft,
      isoPreview,
      isoSet,
    );
    const isoAfter = supposed(now, isoDraft, isoPreview, isoSet)!;
    const ethIso = isoAfter.positions.find((p) => p.symbol === 'ETH-PERP')!;
    expect(isoImpact?.status).toBe('danger');
    expect(isoImpact?.tradesInDanger.some((t) => t.market === 'ETH-PERP' && t.reasons.includes('stop_invalidated'))).toBe(true);
    expect(ethIso.liquidationPrice.known).toBe(true);
    expect(Number(ethIso.liquidationPrice.known ? ethIso.liquidationPrice.value : '0')).toBeGreaterThan(2600);
    expect(dangersAfter(around(now), isoAfter, 'BTC-PERP', isoImpact).some((d) => d.market === 'ETH-PERP' && d.kind === 'late stop')).toBe(
      true,
    );

    // 3. Missing margin mode setting returns unknown (never defaults to cross)
    const noSetting = assessLiveDraft(
      {
        account: now,
        venueMarkets: vMarkets,
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        bills: [],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      isoDraft,
      isoPreview,
      null,
    );
    expect(noSetting?.status).toBe('unknown');

    // 4. Platform fee included: $1,000 @ 10x with $0.55 total fee (4.5bps venue + 1bps platform) leaves $899.45 -> $899.50 bill breached!
    const platBill = assessLiveDraft(
      {
        account: own([], { markets: [{ ...btcMkt, mark: { known: true, value: '100000' } }], mode: 'standard', crossAvailable: '1000' }),
        venueMarkets: [venueMkt('BTC-PERP', '100000')],
        tradingWithdrawable: '1000',
        safeOutsideCash: '0',
        platformFeeBps: '1',
        bills: [{ id: 'b1', name: 'Rent', amount: '899.50', dueDays: 1 }],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      { ...isoDraft, size: { in: 'quote', amount: '1000' }, leverage: '10' },
      { ...then, size: '0.01', value: '1000', margin: '100', price: '100000', fee: '0.55' },
      { leverageBps: 100_000, marginMode: 'cross' },
    );
    expect(platBill?.status).toBe('danger');
    expect(platBill?.billsInDanger.some((b) => b.id === 'b1')).toBe(true);

    // 5. A stop entry counts as the trade it becomes: once it stands nobody is asked again
    const stopEntry = assessLiveDraft(
      {
        account: now,
        venueMarkets: vMarkets,
        tradingWithdrawable: '2500',
        safeOutsideCash: '0',
        bills: [{ id: 'rent', name: 'Rent', amount: '2000', dueDays: 3 }],
        draftBook: null,
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      { ...isoDraft, size: { in: 'base', amount: '0.2' }, when: '91000' },
      { ...then, size: '0.2', value: '18200', margin: '910', price: '91000', fee: '8.19' },
      { leverageBps: 200_000, marginMode: 'cross' },
    );
    expect(stopEntry?.status).toBe('danger');
    expect(stopEntry?.billsInDanger.map(({ id }) => id)).toEqual(['rent']);

    // 6. Known -> unknown projection (portfolio margin) must NOT erase ETH's existing pre-draft warning
    const pmNow = own(
      [position({ symbol: 'ETH-PERP', markPrice: '3000', liquidationPrice: { known: true, value: '2850' }, marginMode: 'cross' })],
      {
        mode: 'portfolio_margin',
        crossAvailable: null,
        orders: [stopOrder('ETH-PERP', 'sell', '2880', '1')],
        markets: [btcMkt, ethMkt],
      },
    );
    expect(dangersOf(around(pmNow)).some((d) => d.market === 'ETH-PERP' && d.kind === 'near liquidation')).toBe(true);
    const pmAfter = supposed(pmNow, isoDraft, isoPreview, { leverageBps: 200_000, marginMode: 'cross' })!;
    const pmDangers = dangersAfter(around(pmNow), pmAfter, 'BTC-PERP');
    expect(pmDangers.some((d) => d.market === 'ETH-PERP' && d.kind === 'near liquidation')).toBe(true);

    // 7. Single calculation consistency: with entry fees (venue + platform) and an attached stop,
    //    withdrawableAfter agrees with Available after (margin + fee, stop loss not double-deducted),
    //    pressing Cut to (maxSafeSize) clears the danger completely, and +1 sizeStep brings it right back!
    const cutDraft: Draft = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      kind: 'market',
      size: { in: 'base', amount: '0.1' },
      leverage: '1',
      stop: '88000',
      target: 'none',
    };
    const cutAccount = own([], {
      mode: 'standard',
      crossAvailable: '9300',
      markets: [btcMkt],
    });
    const evalAt = (baseSize: string) => {
      const val = (Number(baseSize) * 90000).toFixed(2);
      const fee = (Number(val) * 0.00055).toFixed(6);
      const availAfter = (9300 - Number(val) - Number(fee)).toFixed(6);
      return assessLiveDraft(
        {
          account: cutAccount,
          venueMarkets: [vMarkets[0]!],
          tradingWithdrawable: '9300',
          safeOutsideCash: '0',
          platformFeeBps: '1',
          bills: [{ id: 'rent', name: 'Rent on the 1st', amount: '8000', dueDays: 0 }],
          draftBook: null,
          draftMarketId: 'BTC-PERP',
          now: Date.parse('2026-12-25T12:00:00Z'),
        },
        { ...cutDraft, size: { in: 'base', amount: baseSize } },
        {
          ...then,
          size: baseSize,
          value: val,
          margin: val,
          price: '90000',
          fee,
          ifStop: '-200',
          before: { equity: '9300', free: '9300', marginUsed: '0' },
          after: { equity: (9300 - Number(fee)).toFixed(6), free: availAfter, marginUsed: val },
        },
        { leverageBps: 10_000, marginMode: 'cross' },
      )!;
    };
    const initial = evalAt('0.1');
    expect(initial.status).toBe('danger');
    // 9300 - 9000 (margin) - 4.95 (venue 4.5bps + platform 1bp fee) = 295.05 -> $7,704.95 short of $8,000 Rent (stop loss NOT double-counted)
    expect(initial.withdrawableAfter).toBe('295.05');
    expect(initial.billsInDanger[0]?.shortfallAfter).toBe('7704.95');
    expect(initial.smallestCut.is).toBe('cut');
    const safeSz = initial.smallestCut.maxSafeSize!;
    expect(evalAt(safeSz).status).toBe('safe');
    const plusOneStep = (Number(safeSz) + 0.001).toFixed(3);
    expect(evalAt(plusOneStep).status).toBe('danger');

    // 8. Isolated market order at book ask (1573.6, mark 1573.5) matches Hyperliquid's real isolated afterOpen (695.5304),
    //    where the fee comes out of the isolated margin, so Rent ($1,800) shortfall matches $1,800 - $695.53 = $1,104.47.
    const ethIsoVenue = {
      ...venueMkt('ETH-PERP', '1573.5'),
      lotSize: '0.0001',
      takerFeeBps: { known: true as const, value: '4' },
      makerFeeBps: { known: true as const, value: '1' },
    };
    const ethIsoHurt = { ...ethMkt, mark: { known: true as const, value: '1573.5' } };
    const ethIsoBook = {
      bids: [{ price: '1573.5', size: '100' }],
      asks: [{ price: '1573.6', size: '100' }],
    };
    const ethIsoDraft: Extract<Draft, { do: 'open' }> = {
      do: 'open',
      market: 'ETH-PERP',
      side: 'long',
      kind: 'market',
      size: { in: 'quote', amount: '1500' },
      leverage: '1',
      marginMode: 'isolated',
      stop: '1542',
      target: 'none',
    };
    const ethIsoPreview: Preview = {
      ...then,
      size: '0.9485',
      value: '1492.5596',
      margin: '1499.9579',
      price: '1573.6',
      worst: '1581.4',
      fee: '0.74997895',
      before: { equity: '2188.09', free: '2188.09', marginUsed: '0' },
      after: { equity: '2187.2488702', free: '695.5304', marginUsed: '1491.7184702' },
    };
    const ethIsoImpact = assessLiveDraft(
      {
        account: own([], { mode: 'standard', crossAvailable: '2188.09', markets: [ethIsoHurt] }),
        venueMarkets: [ethIsoVenue],
        tradingWithdrawable: '2188.09',
        safeOutsideCash: '0',
        platformFeeBps: '1',
        bills: [{ id: 'rent', name: 'Rent on the 1st', amount: '1800', dueDays: 4 }],
        draftBook: ethIsoBook,
        draftMarketId: 'ETH-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      ethIsoDraft,
      ethIsoPreview,
      { leverageBps: 10_000, marginMode: 'isolated' },
    )!;
    expect(ethIsoImpact.status).toBe('danger');
    expect(Number(ethIsoImpact.withdrawableAfter)).toBeCloseTo(695.5304, 4);
    expect(Number(ethIsoImpact.billsInDanger[0]?.availableAfter)).toBeCloseTo(695.5304, 4);
    expect(Number(ethIsoImpact.billsInDanger[0]?.shortfallAfter)).toBeCloseTo(1104.4696, 4);
  });
});

// Catches: "Cut to" pressed, and the warning back within seconds for $0.07, because the smaller order filled the account to the last cent
// (seen on the beta, intafaced#19106). And Rent named with the safe money inside its amount.
describe('the smaller order an impact warning offers', () => {
  const [cash, sols, leverage, solEntry] = [10_000, 180, 20, 220];
  const rule = (maintenanceRate: string) => ({
    known: true as const,
    value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate, maintenanceDeduction: '0' }],
  });
  const market = (symbol: string, mark: number, lotSize: string) => ({
    symbol,
    kind: 'perpetual' as const,
    quoteAsset: 'USDC',
    mark: { known: true as const, value: String(mark) },
    funding: { known: true as const, value: { rate: '0', intervalSeconds: 3600, nextFundingAt: '2026-12-25T13:00:00Z' } },
    tickSize: '0.01',
    lotSize,
    minOrderNotional: '10',
    maxLeverageBps: 200_000,
    takerFeeBps: { known: true as const, value: '4.5' },
    makerFeeBps: { known: true as const, value: '1.5' },
    listedBy: { known: true as const, value: { kind: 'venue' as const, name: 'Hyperliquid' } },
    marginAccount: { known: true as const, value: { name: 'main', collateralAsset: 'USDC', marginMode: 'cross' as const } },
    marginTiers: rule('0.025'),
  });
  /** The same account and the same order in dollars, with SOL at this price. `slip`: how much dearer than its price BTC is bought. */
  const at = (sol: number, dollars: number, { side = 'long' as 'long' | 'short', held = sols, slip = 0 } = {}) => {
    const [value, gain] = [held * sol, held * (side === 'long' ? sol - solEntry : solEntry - sol)];
    const [equity, btc] = [cash + gain, 90_000];
    const size = (Math.floor((dollars / btc) * 1e5) / 1e5).toFixed(5);
    const [price, fee] = [btc * (1 + slip), (Number(size) * btc * (1 + slip) * 0.00045).toFixed(8)];
    const markets = [market('BTC-PERP', btc, '0.00001'), market('SOL-PERP', sol, '0.01')];
    return assessLiveDraft(
      {
        account: own(
          held === 0
            ? []
            : [
                position({
                  symbol: 'SOL-PERP',
                  side,
                  size: String(held),
                  entryPrice: String(solEntry),
                  markPrice: String(sol),
                  unrealisedPnl: gain.toFixed(8),
                  marginMode: 'cross',
                  margin: (value / leverage).toFixed(8),
                  leverageBps: leverage * 10_000,
                  liquidationPrice: { known: true, value: side === 'long' ? '170' : '270' },
                }),
              ],
          { crossAvailable: (equity - value * 0.025).toFixed(8), markets: markets as never },
        ),
        venueMarkets: markets as never,
        tradingWithdrawable: (equity - Math.max(value / leverage, value * 0.1)).toFixed(8),
        safeOutsideCash: '0',
        bills: [{ id: 'rent', name: 'Rent', amount: '1500', dueDays: 3 }],
        safeMoneyTarget: '2500',
        draftBook: { bids: [{ price: String(btc), size: '100' }], asks: [{ price: price.toFixed(2), size: '100' }] },
        draftMarketId: 'BTC-PERP',
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      {
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        kind: 'market',
        size: { in: 'quote', amount: String(dollars) },
        stop: 'none',
        target: 'none',
      },
      partial<Preview>({
        problems: [],
        size,
        value: (Number(size) * price).toFixed(8),
        margin: null,
        price: price.toFixed(2),
        worst: price.toFixed(2),
        fee,
      }),
      { leverageBps: 50_000, marginMode: 'cross' },
    )!;
  };
  /** The dollars "Cut to" writes into the order. */
  const cutOf = (impact: ReturnType<typeof at>) => Math.ceil(Number(impact.smallestCut.maxSafeSize) * 90_000 * 100) / 100;

  it.each(['long', 'short'] as const)('stays quiet while an open %s goes nearly a hundredth against the person', (side) => {
    const now = at(220, 40_000, { side });
    expect(now.status).toBe('danger');
    expect(now.smallestCut.is).toBe('cut');
    const cut = cutOf(now);
    expect(cut).toBeGreaterThan(1_000);
    const against = (share: number) => 220 * (1 + (side === 'long' ? -share : share));
    for (const share of [0, 0.0001, 0.001, 0.005, 0.0099]) expect(at(against(share), cut, { side }).status, String(share)).toBe('safe');
    // The room is that and no more: the warning itself is still judged to the cent.
    expect(at(against(0.012), cut, { side }).status).toBe('danger');
    expect(at(220, cut + 4_000, { side }).status).toBe('danger');
  });

  it('stays quiet without another trade, when the order costs a little more to get into', () => {
    const cut = cutOf(at(220, 60_000, { held: 0 }));
    expect(cut).toBeGreaterThan(30_000);
    for (const slip of [0, 0.0002, 0.0009]) expect(at(220, cut, { held: 0, slip }).status, String(slip)).toBe('safe');
  });

  it('says to skip the order where no size of it has room', () => {
    // $7,500 can leave less the $2,500 that stay: with 4 % less of SOL there is room for nothing.
    const now = at(208, 40_000, { held: 230 });
    expect(now.status).toBe('danger');
    expect(now.smallestCut).toMatchObject({ is: 'skip_order', maxSafeSize: '0' });
  });

  it('tells how much of what is missing is safe money and not the bill', () => {
    const impact = at(220, 40_000);
    expect(impact).toMatchObject({ reserve: '1000', billsInDanger: [{ name: 'Rent', amount: '1500', cumulativeNeeded: '2500' }] });
    // Every bill is told of, also where nothing is wrong: "Can I afford this?" calls none covered without it.
    expect(impact.bills).toMatchObject([{ name: 'Rent', after: 'breached', shortfallAfter: impact.billsInDanger[0]!.shortfallAfter }]);
    expect(at(220, 100).bills).toMatchObject([{ name: 'Rent', after: 'covered' }]);
    expect(billDangersOf(impact)[0]!.title).toMatch(/^Rent and safe money: /);
    expect(billDangersOf(impact)[0]!.words).toMatch(/^With this trade: Rent and safe money are \S+ short together \(due in 3d\)/);
  });
});

// Catches: 1,000 orders read again for every market that is tried, which held the screen for 150 ms (intafaced#19954), and a kept answer that
// is another than a fresh one.
describe('an account with 1,000 orders that wait', () => {
  const symbols = Array.from({ length: 10 }, (_, i) => `C${i}-PERP`);
  const markets = symbols.map((symbol, i) => ({
    symbol,
    kind: 'perpetual' as const,
    quoteAsset: 'USDC',
    mark: { known: true as const, value: String(100 + i) },
    funding: { known: true as const, value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: '2026-12-25T13:00:00Z' } },
    tickSize: '0.01',
    lotSize: '0.001',
    minOrderNotional: '10',
    maxLeverageBps: 200_000,
    takerFeeBps: { known: true as const, value: '4.5' },
    makerFeeBps: { known: true as const, value: '1.5' },
    listedBy: { known: true as const, value: { kind: 'venue' as const, name: 'Hyperliquid' } },
    marginAccount: { known: true as const, value: { name: 'main', collateralAsset: 'USDC', marginMode: 'cross' as const } },
    marginTiers: {
      known: true as const,
      value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
    },
  }));
  const bills = [{ id: 'rent', name: 'Rent', amount: '1500', dueDays: 3 }];
  const orders = Array.from({ length: 1_000 }, (_, k): VenueOrder => {
    const id = { venueOrderId: String(k), venueClientOrderId: `c${k}` };
    const symbol = symbols[k % 10]!;
    // One in ten is a stop on the whole position, which takes its size from there.
    if (k % 100 < 10) return { ...stopOrder(symbol, 'sell', String(80 + (k % 7)), '0'), ...id };
    return waitingOrder({
      ...id,
      symbol,
      side: k % 3 ? 'buy' : 'sell',
      price: `${90 + (k % 17)}.37`,
      remaining: '0.123',
      locked: '1.2345',
    });
  });
  /** The same thing, with each look at the field `remaining` counted. */
  const counted = <T extends { readonly remaining: string }>(all: readonly T[], look: () => void): T[] =>
    all.map((one) =>
      Object.defineProperty({ ...one }, 'remaining', {
        enumerable: true,
        get: () => {
          look();
          return one.remaining;
        },
      }),
    );
  const account = (rests: VenueOrder[], size = '10') =>
    own(
      symbols
        .slice(0, 4)
        .map((symbol, i) =>
          position({ symbol, size, markPrice: String(100 + i), marginMode: 'cross', liquidationPrice: { known: false } }),
        ),
      { orders: rests, markets: markets as never, crossAvailable: '3000' },
    );
  const trial = (from: HurtAccount, i: number, { waits, leverage = '5' }: { waits?: string; leverage?: string } = {}) => {
    const price = String(100 + i);
    return assessLiveDraft(
      {
        account: from,
        venueMarkets: markets as never,
        tradingWithdrawable: '2500',
        openOrdersMarginHold: '1300',
        safeOutsideCash: '0',
        bills,
        draftBook: i % 2 ? null : { bids: [{ price, size: '1000' }], asks: [{ price, size: '1000' }] },
        draftMarketId: symbols[i]!,
        now: Date.parse('2026-12-25T12:00:00Z'),
      },
      {
        do: 'open',
        market: symbols[i]!,
        side: 'long',
        size: { in: 'base', amount: '60' },
        kind: 'market',
        stop: 'none',
        target: 'none',
        leverage,
      },
      partial<Preview>({ problems: [], size: '60', price, worst: price, fee: '3', ...(waits ? { waits } : {}) }),
      { leverageBps: 50_000, marginMode: 'cross' },
    )!;
  };
  const asked = [{}, { waits: '40' }, { waits: '90', leverage: '3' }];

  it('answers in every market what an account that was never read before answers', () => {
    const now = account(orders);
    const round = (of: () => HurtAccount) => asked.flatMap((more) => symbols.map((_, i) => trial(of(), i, more)));
    const kept = [round(() => now), round(() => now)];
    const fresh = round(() => structuredClone(now));
    expect(kept).toEqual([fresh, fresh]);
    expect(new Set(fresh.map((one) => one.status))).toEqual(new Set(['safe', 'danger']));
    // The size of a stop on the whole position is the size of now, around the very same orders.
    expect(buildOf(account(orders, '20')).orders.find((one) => one.kind === 'stop')?.remaining).toBe('20');
    expect(buildOf(now).orders.find((one) => one.kind === 'stop')?.remaining).toBe('10');
  });
  const buildOf = (from: HurtAccount) =>
    buildImpactAccount({
      account: from,
      venueMarkets: markets as never,
      tradingWithdrawable: '2500',
      safeOutsideCash: '0',
      bills,
      draftBook: null,
      draftMarketId: symbols[0]!,
      now: 0,
    });

  // Counted and not timed: a busy machine is slow without a fault.
  it('reads each order once, however many markets are tried and prices move', () => {
    let looks = 0;
    const rests = counted(orders, () => (looks += 1));
    trial(account(rests), 0);
    const once = looks;
    expect(once).toBeGreaterThanOrEqual(orders.length);
    for (const more of asked) for (const i of symbols.keys()) trial(account(rests), i, more);
    expect(looks).toBe(once);
  });

  it('reads the figures of an order once for every account that holds it', () => {
    let looks = 0;
    const base = buildOf(account(orders));
    const rests = counted(base.orders, () => (looks += 1));
    const draft = (symbol: string): ImpactDraft => ({ symbol, side: 'long', size: '60', kind: 'market', leverage: 5, marginMode: 'cross' });
    const holding = (more: Partial<ImpactAccount>): ImpactAccount => ({ ...base, orders: rests, ...more });
    const answers = symbols.map((symbol) => assessDraftImpact(holding({}), draft(symbol)));
    // Another list of the same orders, as after one of them was changed.
    assessDraftImpact(holding({ orders: [...rests] }), draft(symbols[0]!));
    expect(looks).toBe(orders.length);
    expect(answers).toEqual(symbols.map((symbol) => assessDraftImpact(structuredClone(base), draft(symbol))));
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
      words: '1 stop loss and 1 order stay at the exchange. ETH stop loss waits on our server and not at the exchange.',
      stays: { stops: 1, targets: 0, orders: 1 },
      ends: 0,
      bare: ['ETH-PERP'],
      fix: { do: 'protect', market: 'ETH-PERP', stop: '97', target: 'keep' },
    });
  });

  it('says how much of a trade its stop leaves open, and offers the same stop for all of it', () => {
    expect(leavingOf(around(own([position()], { orders: [stop('95', '0.06')] })))).toMatchObject({
      words: '1 stop loss stays at the exchange. The stop loss on BTC covers only 0.06 of 1.',
      bare: ['BTC-PERP'],
      fix: { do: 'protect', market: 'BTC-PERP', stop: '95', target: 'keep' },
    });
  });
});
