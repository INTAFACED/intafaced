// @vitest-environment node
import { DAILY_LOSS_GET } from '@intafaced/contracts/trade-daily-loss-procedures';
import { describe, expect, it, vi } from 'vitest';
import { add, dec, str, ZERO } from '../data/decimal';
import type { VenueListedWithdrawal } from '../features/protocol/venue-wallet/venue-account-api';
import type { VenueUp } from '../features/trade/plain';
import { hurtFixture, stopOrder } from '../features/trade/risk/__fixtures__/hurt-fixture';
import type { HurtAccount } from '../features/trade/risk/hurt';
import { priceStepOf } from '../features/trade/screen/perps/price-step';
import {
  venueApi,
  type VenueArrival,
  type VenueFill,
  type VenueFundingPayment,
  type VenueOrder,
  type VenuePosition,
} from '../features/trade/venue-api';
import { createApiClient, NOT_SENT } from '../shared/api';
import { eventsOf, positionOf, tradeEventOf } from './live/account';
import { cell } from './live/cell';
import { dealOf, type Known as DealKnown, type Run } from './live/deal/tell';
import { book, inFront } from './live/market';
import type { Moved } from './live/money/moved';
import { changeOf, pastOf } from './live/money/past';
import { openAfter, readFacts } from './live/orders/facts';
import { isVenueOrderFinal, isVenueOrderWorking } from './live/orders/order-status';
import { recordsOf } from './live/orders/record';
import { soFar } from './live/orders/so-far';
import { EXCHANGE_AWAY, notSent, passes, readNoAnswer, refusedAs, said, scrubWords } from './live/orders/words';
import { dangersOf, leavingOf, type Around } from './live/risk/dangers';
import { dollarFee, tradesOf, untoldOf, walked } from './live/trades-of';
import type { Answer } from './live/store';
import type { DealOrder } from './plug/deal';

const OWNER = '0x00000000000000000000000000000000000000a1';
const NO_ORDERS: Answer<VenueOrder[]> = { value: [], at: 1_000 };
const iso = (minutes: number) => new Date(Date.UTC(2026, 11, 24, 12) + minutes * 60_000).toISOString();

const makeFill = (over: Partial<VenueFill> & Pick<VenueFill, 'fillId' | 'side' | 'amount' | 'price' | 'filledAt'>): VenueFill => ({
  venueClientOrderId: null,
  symbol: 'BTC-PERP',
  role: 'taker',
  positionBefore: '0',
  venueFee: '0.1',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl: '0',
  origin: 'user',
  ...over,
});

const makePosition = (over: Partial<VenuePosition> = {}): VenuePosition => ({
  symbol: 'ETH-PERP',
  side: 'long',
  size: '1',
  entryPrice: '1000',
  markPrice: '1040',
  unrealisedPnl: '40',
  marginMode: 'cross',
  margin: '52',
  leverageBps: 200_000,
  liquidationPrice: { known: false },
  ...over,
});

describe('live/money/past invariants (#17645)', () => {
  // Catches: money moved into Spending distorting trading PnL or failing to count as gone out when Spending is excluded from recorded statements (#17645).
  it('counts a transfer to Spending as gone out in recorded-only history without distorting trading gains', () => {
    const t0 = Date.UTC(2026, 11, 1, 0, 0);
    const tMove = Date.UTC(2026, 11, 10, 0, 0);
    const tNow = Date.UTC(2026, 11, 20, 0, 0);
    const toSpending: Moved = {
      id: 'm:spending',
      at: tMove,
      kind: 'own',
      what: 'transfer',
      state: 'done',
      words: 'USDC moved to Spending',
      more: null,
      market: null,
      asset: 'USDC',
      amount: '199',
      where: 'wallet',
      legs: [
        { where: 'wallet', asset: 'USDC', amount: dec('-199')! },
        { where: 'spending', asset: 'USDC', amount: dec('199')! },
      ],
      fee: null,
      closed: ZERO,
      funding: ZERO,
      to: 'spending',
      other: null,
    };
    const past = pastOf({
      now: tNow,
      has: [
        { where: 'trading', asset: 'USDC', amount: dec('500')!, value: dec('500')! },
        { where: 'wallet', asset: 'USDC', amount: dec('301')!, value: dec('301')! },
      ],
      worth: dec('801')!,
      made: [
        { at: t0, until: ZERO },
        { at: tNow, until: ZERO },
      ],
      moved: [toSpending],
      drift: ZERO,
      known: [],
      price: () => null,
      only: ['trading', 'wallet'],
      notes: ['Spending isn’t in here: what you move there counts as gone out.'],
    });

    expect('why' in past).toBe(false);
    if ('why' in past) return;
    const delta = changeOf(past.moments[0]!, past.moments.at(-1)!, past.note);
    expect(delta).toMatchObject({
      from: '1000',
      to: '801',
      withdrawals: '-199',
      deposits: '0',
      trading: '0',
      coins: '0',
      note: 'Spending isn’t in here: what you move there counts as gone out.',
    });
  });

  // Catches: an unrecorded cutoff for one place blanking moments that lie at or after the known start (#17645).
  it('keeps moments after an unrecorded place cutoff instead of blanking the entire series', () => {
    const t0 = Date.UTC(2026, 11, 1, 0, 0);
    const tCut = Date.UTC(2026, 11, 5, 0, 0);
    const tNow = Date.UTC(2026, 11, 10, 0, 0);
    const past = pastOf({
      now: tNow,
      has: [{ where: 'trading', asset: 'USDC', amount: dec('1050')!, value: dec('1050')! }],
      worth: dec('1050')!,
      made: [
        { at: t0, until: dec('50')! },
        { at: tCut, until: dec('50')! },
        { at: tNow, until: ZERO },
      ],
      moved: [],
      drift: ZERO,
      known: [{ from: tCut, words: 'What moved in your wallet on Arbitrum before then isn’t listed.' }],
      price: () => null,
      only: ['trading'],
    });
    expect('why' in past).toBe(false);
    if ('why' in past) return;
    expect(past.moments.length).toBeGreaterThanOrEqual(2);
    expect(past.moments[0]!.t).toBe(tCut);
    expect(past.stopped).toContain('Arbitrum');
  });
});

describe('live/trades-of, so-far, record, and deal/tell invariants (#17677, #18266, #18286)', () => {
  // Catches: trades whose opening fills fell off the exchange's history window disappearing silently from Activity instead of being named in `untold` (#17677).
  it('records delisted or truncated trades in untold so Activity names what it cannot count', () => {
    const orphanClose = makeFill({
      fillId: 'f-orphan',
      symbol: 'SKHY-PERP',
      side: 'buy',
      amount: '10',
      positionBefore: '-10',
      price: '120',
      realisedPnl: '500',
      filledAt: iso(10),
    });
    const out = walked([orphanClose], []);
    expect(out.ended).toEqual([]);
    expect(out.untold).toEqual([{ market: 'SKHY-PERP', at: Date.parse(iso(10)) }]);
    expect(untoldOf([orphanClose])).toEqual([{ market: 'SKHY-PERP', at: Date.parse(iso(10)) }]);
  });

  // Catches: losing a unit when a reversal splits an indivisible fee, or giving the new side the old side's funding.
  it('an unchanged-price reversal and close cost exactly the single fee plus funding', () => {
    const open = makeFill({ fillId: 'a', side: 'buy', amount: '1', price: '100', venueFee: '0', filledAt: iso(0) });
    const turn = makeFill({
      fillId: 'b',
      side: 'sell',
      positionBefore: '1',
      amount: '3',
      price: '100',
      venueFee: str(5n),
      builderFee: str(2n),
      filledAt: iso(60),
    });
    const close = makeFill({ fillId: 'c', side: 'buy', positionBefore: '-2', amount: '2', price: '100', venueFee: '0', filledAt: iso(61) });
    const funding: VenueFundingPayment[] = [
      {
        paymentId: 'hour',
        symbol: open.symbol,
        side: 'long',
        size: '1',
        markPrice: '100',
        rate: '0.005',
        amount: '-0.5',
        asset: 'USDC',
        periodAt: turn.filledAt,
      },
    ];
    const short = makePosition({ symbol: open.symbol, side: 'short', size: '2', entryPrice: '100', markPrice: '100', unrealisedPnl: '0' });
    const running = soFar(short, [open, turn], funding);
    // Seven units divided across three lots. Four follow the two new lots and three stay with the old one.
    expect(running).toMatchObject({ fees: str(4n), net: str(-4n), funding: '0' });
    const trades = tradesOf([open, turn, close], funding);
    expect(trades).toHaveLength(2);
    expect(trades[0]).toMatchObject({ side: 'short', result: running!.net });
    expect(trades[1]).toMatchObject({ side: 'long', result: str(dec('-0.5')! - 3n) });
    expect(add(dec(trades[0]!.result)!, dec(trades[1]!.result)!)).toBe(dec('-0.5')! - 7n);
  });

  // Catches: Trade.size summing all scale-ins instead of recording peak open size, or subtracting non-USD feeAsset units from USD PnL (#18266).
  it('sets Trade.size to peak open size (with traded for cumulative adds) and guards non-USD feeAsset sums', () => {
    const scaled: VenueFill[] = [
      makeFill({ fillId: 's1', side: 'buy', amount: '1', positionBefore: '0', price: '100', venueFee: '0.1', filledAt: iso(1) }),
      makeFill({
        fillId: 's2',
        side: 'sell',
        amount: '0.5',
        positionBefore: '1',
        price: '110',
        venueFee: '0.05',
        realisedPnl: '5',
        filledAt: iso(2),
      }),
      makeFill({ fillId: 's3', side: 'buy', amount: '0.5', positionBefore: '0.5', price: '105', venueFee: '0.05', filledAt: iso(3) }),
      makeFill({
        fillId: 's4',
        side: 'sell',
        amount: '1',
        positionBefore: '1',
        price: '120',
        venueFee: '0.1',
        realisedPnl: '17.5',
        filledAt: iso(4),
      }),
    ];
    const trades = tradesOf(scaled, []);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ size: '1', traded: '1.5', result: '22.2' });

    const nonUsdFills: VenueFill[] = [
      makeFill({
        fillId: 'h1',
        side: 'buy',
        amount: '1',
        positionBefore: '0',
        price: '100',
        venueFee: '0.01',
        feeAsset: 'HYPE',
        filledAt: iso(1),
      }),
      makeFill({
        fillId: 'h2',
        side: 'sell',
        amount: '1',
        positionBefore: '1',
        price: '110',
        venueFee: '0.01',
        feeAsset: 'HYPE',
        realisedPnl: '10',
        filledAt: iso(2),
      }),
    ];
    const nonUsd = walked(nonUsdFills, []);
    expect(nonUsd.ended).toEqual([]);
    expect(nonUsd.untold).toEqual([{ market: 'BTC-PERP', at: Date.parse(iso(2)) }]);

    expect(dollarFee({ feeAsset: 'HYPE' }, ZERO)).toBe(true);
    expect(dollarFee({ feeAsset: 'HYPE' }, dec('0.01')!)).toBe(false);
    expect(dollarFee({ feeAsset: 'USDC' }, dec('0.01')!)).toBe(true);
  });

  // Catches: soFar mixing non-dollar feeAsset units into dollar fees/net or dropping opening-day funding (#18266).
  it('soFar includes opening-day funding for USD fees and returns null on non-USD feeAsset', () => {
    const pos = makePosition({ symbol: 'BTC-PERP', side: 'long', size: '1', entryPrice: '100', markPrice: '110', unrealisedPnl: '10' });
    const usdOpen = makeFill({
      fillId: 'u1',
      side: 'buy',
      amount: '1',
      positionBefore: '0',
      price: '100',
      venueFee: '0.2',
      feeAsset: 'USDC',
      filledAt: iso(1),
    });
    const funding: VenueFundingPayment[] = [
      {
        paymentId: 'fp1',
        symbol: 'BTC-PERP',
        side: 'long',
        size: '1',
        markPrice: '100',
        rate: '0.005',
        amount: '-0.5',
        asset: 'USDC',
        periodAt: iso(5),
      },
    ];
    const ok = soFar(pos, [usdOpen], funding);
    expect(ok).toMatchObject({ fees: '0.2', funding: '0.5', net: '-0.7' });

    const hypeOpen = makeFill({
      fillId: 'u2',
      side: 'buy',
      amount: '1',
      positionBefore: '0',
      price: '100',
      venueFee: '0.02',
      feeAsset: 'HYPE',
      filledAt: iso(1),
    });
    expect(soFar(pos, [hypeOpen], funding)).toBeNull();
  });

  // Catches: OrderRecord.brings and DealOrder.brings subtracting non-USD coin fees from USD realisedPnl (#18286).
  it('sets OrderRecord.brings and DealOrder.brings to null when closing fee is non-zero in a non-USD feeAsset', () => {
    const openHype = makeFill({
      fillId: 'r1',
      venueClientOrderId: 'ord-open',
      side: 'buy',
      amount: '1',
      positionBefore: '0',
      price: '100',
      venueFee: '0',
      feeAsset: 'HYPE',
      filledAt: iso(1),
    });
    const closeHype = makeFill({
      fillId: 'r2',
      venueClientOrderId: 'ord-close',
      side: 'sell',
      amount: '1',
      positionBefore: '1',
      price: '110',
      venueFee: '0.02',
      feeAsset: 'HYPE',
      realisedPnl: '10',
      filledAt: iso(2),
    });
    const closeUsd = makeFill({
      fillId: 'r3',
      venueClientOrderId: 'ord-usd',
      side: 'sell',
      amount: '1',
      positionBefore: '1',
      price: '110',
      venueFee: '0.2',
      feeAsset: 'USDC',
      realisedPnl: '10',
      filledAt: iso(3),
    });

    const recsHype = recordsOf([openHype, closeHype], [], () => null);
    expect(recsHype.find((r) => r.id === 'ord-close')?.brings).toBeNull();

    const recsUsd = recordsOf([openHype, closeUsd], [], () => null);
    expect(recsUsd.find((r) => r.id === 'ord-usd')?.brings).toBe('9.8');

    const { running } = walked([openHype], []);
    const closeStep = {
      fill: closeHype,
      at: Date.parse(iso(2)),
      amount: dec('1')!,
      before: dec('1')!,
      price: dec('110')!,
      adds: false,
      fee: dec('0.02')!,
      made: dec('10')!,
    };
    const run: Run = {
      it: { ...running[0]!, steps: [...running[0]!.steps, closeStep], closed: dec('10')!, fees: add(ZERO, dec('0.02')!) },
      end: Date.parse(iso(2)),
    };
    const all: DealKnown = {
      market: 'BTC-PERP',
      runs: [run],
      signed: [],
      listed: [],
      holds: [],
      told: [],
      position: null,
      now: Date.parse(iso(10)),
    };
    const deal = dealOf(all, 'ord-open');
    const closeOrder = deal?.steps.find((s): s is DealOrder => s.what === 'order' && s.id === 'ord-close');
    expect(closeOrder?.brings).toBeNull();
  });
});

describe('live/orders/words and order-status invariants (#16862, #18227)', () => {
  // Catches: an unreadable/unreachable service error reported as "The venue refused it" or leaking raw service codes/practice wording (#16862, #18227).
  it('never reports unreadable or unreachable responses as a venue refusal and scrubs raw codes', () => {
    for (const failure of [
      { ok: false as const, reason: 'invalid_response' as const, message: 'Unexpected token < in JSON' },
      { ok: false as const, reason: 'unreachable' as const, message: 'Failed to fetch' },
      { ok: false as const, reason: 'uncertain' as const, message: 'Connection reset' },
      { ok: false as const, reason: 'error' as const, code: NOT_SENT, message: 'Gateway restarting' },
    ]) {
      const ref = refusedAs(failure);
      expect(ref.words).not.toMatch(/venue refused/i);
      expect(passes(ref)).toBe(true);
    }

    const venueDown = refusedAs({ ok: false, reason: 'error', code: 'trade.venue.venue_down', message: 'Upstream 502' });
    expect(venueDown.words).toBe(EXCHANGE_AWAY);
    expect(venueDown.words).not.toMatch(/venue refused/i);

    expect(readNoAnswer({ ok: false, reason: 'unreachable', message: 'offline' })).toBe(true);
    expect(readNoAnswer({ ok: false, reason: 'uncertain', message: 'timed out' })).toBe(false);

    expect(said('trade.venue_down')).not.toBe('trade.venue_down');
    expect(scrubWords('Practice account failed at 2026-12-25T00:00:00.000Z')).not.toMatch(/practice|2026-12-25T/i);

    expect(notSent({ kind: 'rejected' })).toEqual({
      refused: 'next.wallet_rejected',
      words: 'You turned it down in your wallet. Nothing was sent.',
    });
  });

  // Catches: raw `.status === 'open'` treating `'partially_filled'` or `'pending'` orders as final (#18227).
  it('classifies open, partially_filled and pending as working and filled/canceled/rejected/expired as final', () => {
    for (const working of ['open', 'partially_filled', 'pending']) {
      expect(isVenueOrderWorking(working), working).toBe(true);
      expect(isVenueOrderFinal(working), working).toBe(false);
    }
    for (const finalStatus of ['filled', 'canceled', 'rejected', 'expired']) {
      expect(isVenueOrderWorking(finalStatus), finalStatus).toBe(false);
      expect(isVenueOrderFinal(finalStatus), finalStatus).toBe(true);
    }
    expect(isVenueOrderWorking('unknown')).toBe(false);
    expect(isVenueOrderFinal('unknown')).toBe(false);
  });
});

describe('live/orders/facts invariants (#17322)', () => {
  // Catches: readFacts omitting `terms: true` on DAILY_LOSS_GET so every ticket refresh triggers a full-day fills+funding scan for users with no daily limit (#17322).
  it('reads daily loss with terms: true and skips leverage calls for spot markets', async () => {
    const paths: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input, 'https://here.test');
      if (url.pathname === '/api/v1/together') {
        for (const part of url.searchParams.getAll('ask')) paths.push(new URL(part, url).pathname);
      } else paths.push(url.pathname);
      return new Response(JSON.stringify({ code: 'away', message: 'away' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    });
    const api = createApiClient({ token: () => 'token', fetch: fetchMock as typeof globalThis.fetch });
    const callSpy = vi.spyOn(api, 'call');
    const status = { builder: null } as VenueUp;

    await readFacts({ venue: venueApi(api), api, status, owner: OWNER, rates: Promise.resolve(null) }, 'BTC-PERP');
    expect(callSpy).toHaveBeenCalledWith(DAILY_LOSS_GET, { owner: OWNER, terms: true }, expect.anything());

    expect(paths).toContain('/api/v1/venue/leverage');
    paths.length = 0;
    await readFacts({ venue: venueApi(api), api, status, owner: OWNER, rates: Promise.resolve(null) }, 'ETH-USDC');
    expect(paths).not.toContain('/api/v1/venue/leverage');
    expect(paths).toContain('/api/v1/venue/balances');
  });

  // Catches: stale post-fill position snapshots misreported as open or closed.
  it('openAfter returns undefined on stale mismatch, null on exact close, and updated size on valid fill', () => {
    const was = makePosition({ symbol: 'ETH-PERP', side: 'long', size: '2' });
    const halfLeft = makePosition({ symbol: 'ETH-PERP', side: 'long', size: '1' });
    expect(openAfter(was, { side: 'sell', filled: '1' }, halfLeft)).toEqual({ side: 'long', size: '1' });
    expect(openAfter(was, { side: 'sell', filled: '2' }, null)).toBeNull();
    // Stale snapshot still showing size 2 after selling 1 must return undefined.
    expect(openAfter(was, { side: 'sell', filled: '1' }, was)).toBeUndefined();
  });
});

describe('live/risk/dangers invariants (#17460, #18220)', () => {
  const baseMarket = hurtFixture('isolated').markets!.find((one) => one.symbol === 'ETH-PERP')!;
  const nvdaMarket = {
    ...baseMarket,
    symbol: 'NVDA-PERP',
    tickSize: '0.1',
    priceSignificantFigures: null,
    mark: { known: true as const, value: '100' },
  };
  const makeAround = (account: HurtAccount, over: Partial<Around> = {}): Around => ({
    account,
    fills: [],
    equity: dec('10000'),
    atStop: () => null,
    leaveBps: () => dec('5'),
    closed: () => null,
    silent: () => false,
    funding: () => null,
    now: Date.parse('2026-12-24T12:00:00Z'),
    ...over,
  });

  // Catches: near-liquidation on a stopped trade dropping `far` or hiding that liquidation only happens "without its stop" (#17460).
  it('emits near-liquidation with far and "without its stop" on a protected trade, and no-stop with liquidation loss from price', () => {
    const nvda = makePosition({
      symbol: 'NVDA-PERP',
      side: 'long',
      size: '10',
      entryPrice: '100',
      markPrice: '100',
      unrealisedPnl: '0',
      marginMode: 'isolated',
      margin: '100',
      leverageBps: 100_000,
      liquidationPrice: { known: true, value: '91' },
    });
    const fullStop = stopOrder('NVDA-PERP', 'sell', '95', '10');
    const protectedAccount: HurtAccount = {
      positions: [nvda],
      orders: [fullStop],
      protections: [],
      markets: [nvdaMarket],
      mode: 'unified',
      crossAvailable: null,
    };
    const near = dangersOf(makeAround(protectedAccount)).find((d) => d.kind === 'near liquidation');
    expect(near).toBeDefined();
    expect(near!.far).toBe('0.09');
    expect(near!.words).toContain('Without its stop');
    expect(near!.when).toContain('without its stop');

    const bareAccount: HurtAccount = { ...protectedAccount, orders: [] };
    const noStop = dangersOf(makeAround(bareAccount)).find((d) => d.kind === 'no stop');
    expect(noStop).toBeDefined();
    expect(noStop!.words).toContain('NVDA has no stop');
    expect(noStop!.words).toContain('by its price');

    const leaving = leavingOf(makeAround(bareAccount));
    expect(leaving.bare).toEqual(['NVDA-PERP']);
    expect(leaving.words).toContain('no stop');
  });
});

describe('live/account invariants (#18282, #18253, #18247, #18266)', () => {
  // Catches: multiplying the rounded average entry by size. The three lots cost exactly 1000 on both sides.
  it.each([
    ['long', '350', '50', '0.1'],
    ['short', '310', '70', '0.14'],
  ] as const)('uses the booked entry value for a %s return', (side, markPrice, unrealisedPnl, share) => {
    const position = makePosition({ side, size: '3', entryPrice: '333.33', markPrice, unrealisedPnl, leverageBps: 20_000 });
    expect(positionOf(position, NO_ORDERS, null, undefined, null).share).toBe(share);
  });

  // Catches: Position.share ROE drifting on cross margin or flipping sign on isolated positions with negative posted margin (#18282),
  // and guardsRead/noLiquidation collapsing unknown states (#18247, #18227).
  it('computes exact Position.share ROE and honest guardsRead and liquidation unread flags', () => {
    const cross = positionOf(makePosition({}), NO_ORDERS, null, undefined, null);
    expect(cross.share).toBe('0.8');
    expect(cross.guardsRead).toBe('known');
    expect(cross.noLiquidation).toBeUndefined();
    expect(cross.unread).toContain('liquidation');

    const isolatedNegMargin = positionOf(
      makePosition({
        size: '2',
        entryPrice: '1000',
        markPrice: '1250',
        unrealisedPnl: '500',
        marginMode: 'isolated',
        margin: '-125',
        leverageBps: 100_000,
        liquidationPrice: { known: false, none: true },
      }),
      { value: [], at: 1_000, late: true },
      null,
      undefined,
      null,
    );
    expect(isolatedNegMargin.share).toBe('2.5');
    expect(isolatedNegMargin.guardsRead).toBe('old');
    expect(isolatedNegMargin.noLiquidation).toBe(true);
    expect(isolatedNegMargin.unread ?? []).not.toContain('liquidation');

    const unreadOrders = positionOf(makePosition({}), { missing: 'unread', why: 'offline' }, null, undefined, null);
    expect(unreadOrders.guardsRead).toBe('unknown');
  });

  // Catches: non-USD feeAsset subtracted into Event.effect or non-USD deposit/withdrawal quantities emitted as USD Event.amount (#18253, #18266).
  it('computes net Event.effect for USD fees, omits effect for non-USD fees, and nulls Event.amount for non-USD transfers', () => {
    const usdClose = makeFill({
      fillId: 'e1',
      symbol: 'ETH-PERP',
      side: 'sell',
      amount: '1',
      positionBefore: '1',
      price: '100',
      venueFee: '0.09',
      realisedPnl: '0.05',
      filledAt: iso(1),
    });
    expect(tradeEventOf([usdClose])).toMatchObject({ amount: '0.05', effect: '-0.04' });

    const hypeClose = makeFill({
      fillId: 'e2',
      symbol: 'ETH-PERP',
      side: 'sell',
      amount: '1',
      positionBefore: '1',
      price: '100',
      venueFee: '0.01',
      feeAsset: 'HYPE',
      realisedPnl: '5',
      filledAt: iso(2),
    });
    const hypeEv = tradeEventOf([hypeClose]);
    expect(hypeEv.amount).toBe('5');
    expect('effect' in hypeEv).toBe(false);

    const dep: VenueArrival = { arrivalId: 'a1', kind: 'deposit', asset: 'ETH', amount: '0.25', arrivedAt: iso(1) };
    const wd: VenueListedWithdrawal = {
      nonce: 'w1',
      asset: 'USDC',
      amount: '50',
      destination: null,
      status: 'done',
      fee: { known: false },
      networkFee: { known: false },
      askedAt: iso(2),
    };
    const evs = eventsOf([dep], [wd], [], []);
    expect(evs.find((e) => e.id === 'a1')).toMatchObject({ amount: null, words: '0.25 ETH deposited' });
    expect(evs.find((e) => e.id === 'withdrawal:w1')).toMatchObject({ amount: '-50', words: 'USDC withdrawn' });
  });
});

describe('live/market and live/cell invariants (#17291, #17822, #18238)', () => {
  // Catches: a side chart stealing front-market polling priority from the desk's active market (#17291),
  // and visitor prices losing significant-figure stepping when public markets provide priceSignificantFigures (#17822).
  it('keeps inFront pinned to the active market when beside charts subscribe and enforces 5-sig-fig price stepping', async () => {
    book('BTC-PERP');
    await Promise.resolve();
    expect(inFront()).toBe('BTC-PERP');

    book('NEAR-PERP', undefined, true);
    await Promise.resolve();
    expect(inFront()).toBe('BTC-PERP');

    expect(priceStepOf({ tickSize: '0.001', priceSignificantFigures: 5 }, '7419.8')).toBe('0.1');
    expect(priceStepOf({ tickSize: '0.001', priceSignificantFigures: null }, '7419.8')).toBe('0.001');
  });

  // Catches: cell.set silently dropping at/why changes or crashing with TypeError on bigint snapshots (#18238).
  it('cell preserves bigint values, notifies on at/why transitions, and skips identical snapshots', () => {
    const store = cell<{ scaled: bigint }>({ is: 'known', value: { scaled: dec('12.34')! }, at: 10 });
    const hits = vi.fn();
    const stop = store.watch(hits);

    store.set({ is: 'known', value: { scaled: dec('12.34')! }, at: 10 });
    expect(hits).toHaveBeenCalledTimes(0);

    store.set({ is: 'known', value: { scaled: dec('12.34')! }, at: 20 });
    store.set({ is: 'unknown', why: 'offline' });
    store.set({ is: 'unknown', why: 'timeout' });
    expect(hits).toHaveBeenCalledTimes(3);
    const snap = cell({ is: 'known', value: dec('12.34')!, at: 1 }).read();
    expect(snap.is === 'known' ? str(snap.value) : null).toBe('12.34');
    stop();
  });
});
