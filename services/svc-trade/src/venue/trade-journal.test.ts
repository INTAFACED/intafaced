import { describe, expect, it } from 'vitest';
import { add, parseAmount as a, sub, type Amount } from '@intafaced/ledger-client/money';
import { tradeJournalSchema } from '@intafaced/contracts/trade-journal-procedures';
import { partial } from '@intafaced/service-kit/testing';
import {
  VenueRefusalError,
  decodeVenueWire,
  encodeVenueWire,
  type UserVenueDescriptor,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenuePosition,
  type PreparedVenueAction,
  type VenueCandle,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { journalTrade, readTradeJournal, roundTrips, type JournalVenue } from './trade-journal.js';
import { InMemoryTradeJournalStore } from './trade-journal-store.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';

const at = (hhmmss: string) => new Date(`2026-11-20T${hhmmss}.000Z`);

function fill(
  over: Partial<UserVenueFill> & Pick<UserVenueFill, 'fillId' | 'symbol' | 'side' | 'price' | 'amount' | 'filledAt'>,
): UserVenueFill {
  return { venueClientOrderId: null, role: 'taker', venueFee: a('0'), builderFee: a('0'), feeAsset: 'USDC', realisedPnl: null, ...over };
}

function candle(hhmm: string, low: string, high: string): VenueCandle {
  return { openAt: at(`${hhmm}:00`), openPrice: a(low), highPrice: a(high), lowPrice: a(low), closePrice: a(high), baseVolume: a('1') };
}

function trigger(
  symbol: string,
  side: 'buy' | 'sell',
  role: 'stop_loss' | 'take_profit',
  price: string,
  placedAt: Date,
  parent: string | null,
): UserVenueOrderRecord {
  return {
    placedAt,
    order: partial<UserVenueOrder>({
      venueOrderId: `${role}-${price}`,
      venueClientOrderId: null,
      symbol,
      side,
      price: a(price),
      reduceOnly: true,
      trigger: { price: a(price), source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
      parentClientOrderId: parent,
    }),
  };
}

function payment(symbol: string, side: 'long' | 'short', amount: string, periodAt: Date): UserVenueFundingPayment {
  return {
    paymentId: `fund-${symbol}-${periodAt.toISOString()}`,
    symbol,
    side,
    size: a('2'),
    markPrice: a('100'),
    rate: a('0'),
    amount: a(amount),
    asset: 'USDC',
    periodAt,
  };
}

const btcFills = [
  fill({
    fillId: 'b1',
    venueClientOrderId: 'c-entry',
    symbol: 'BTC-PERP',
    side: 'buy',
    price: a('100'),
    amount: a('1'),
    venueFee: a('0.05'),
    builderFee: a('0.01'),
    filledAt: at('10:00:30'),
  }),
  fill({
    fillId: 'b2',
    venueClientOrderId: 'c-add',
    symbol: 'BTC-PERP',
    side: 'buy',
    price: a('102'),
    amount: a('1'),
    venueFee: a('0.06'),
    filledAt: at('10:02:10'),
  }),
  fill({
    fillId: 'b3',
    venueClientOrderId: 'c-exit',
    symbol: 'BTC-PERP',
    side: 'sell',
    price: a('110'),
    amount: a('2'),
    venueFee: a('0.11'),
    realisedPnl: a('18'),
    filledAt: at('10:05:20'),
  }),
];
const btcCandles = [
  candle('09:59', '90', '120'),
  candle('10:00', '98', '100.5'),
  candle('10:01', '99.5', '101'),
  candle('10:02', '101', '103'),
  candle('10:03', '102', '106'),
  candle('10:04', '105', '109'),
  candle('10:05', '108', '110.5'),
  candle('10:06', '109', '113'),
  candle('10:07', '95', '110'),
];
const btcOrders = [
  trigger('BTC-PERP', 'sell', 'stop_loss', '96', at('10:00:30'), 'c-entry'),
  trigger('BTC-PERP', 'sell', 'take_profit', '112', at('10:00:30'), 'c-entry'),
  trigger('BTC-PERP', 'sell', 'stop_loss', '100', at('10:03:00'), null),
];
const btcFunding = [
  payment('BTC-PERP', 'long', '-0.5', at('10:04:00')),
  payment('BTC-PERP', 'long', '-9', at('09:00:00')),
  payment('ETH-PERP', 'long', '-7', at('10:04:00')),
];

const ethFills = [
  fill({
    fillId: 'e1',
    symbol: 'ETH-PERP',
    side: 'sell',
    price: a('50'),
    amount: a('3'),
    venueFee: a('0.3'),
    realisedPnl: a('5'),
    filledAt: at('10:06:00'),
  }),
  fill({
    fillId: 'e2',
    symbol: 'ETH-PERP',
    side: 'buy',
    price: a('45'),
    amount: a('2'),
    venueFee: a('0.09'),
    realisedPnl: a('10'),
    filledAt: at('10:08:00'),
  }),
  fill({ fillId: 'e3', symbol: 'ETH-PERP', side: 'buy', price: a('46'), amount: a('1'), venueFee: a('0.046'), filledAt: at('10:09:00') }),
];
const ethCandles = [candle('10:06', '49.5', '51'), candle('10:07', '44', '50'), candle('10:08', '44.5', '46'), candle('10:09', '45', '46')];

describe('trade journal: round trips from the venue fills', () => {
  it('a long one fill turns short is two trades at the same time, the fill, its fees and the realised result split by size', () => {
    const fills = [
      fill({
        fillId: 'f1',
        symbol: 'SOL-PERP',
        side: 'buy',
        price: a('100'),
        amount: a('1'),
        venueFee: a('0.1'),
        filledAt: at('10:00:10'),
      }),
      fill({
        fillId: 'f2',
        symbol: 'SOL-PERP',
        side: 'sell',
        price: a('105'),
        amount: a('3'),
        venueFee: a('0.3'),
        builderFee: a('0.03'),
        realisedPnl: a('5'),
        filledAt: at('10:01:10'),
      }),
      fill({
        fillId: 'f3',
        symbol: 'SOL-PERP',
        side: 'buy',
        price: a('103'),
        amount: a('2'),
        venueFee: a('0.2'),
        realisedPnl: a('4'),
        filledAt: at('10:02:10'),
      }),
    ];
    const candles = [candle('10:00', '99', '101'), candle('10:01', '104', '106'), candle('10:02', '102', '104')];
    const [long, short] = roundTrips(fills, new Map()).map((trip) =>
      journalTrade(trip, { stop: null, target: null }, { candles, funding: [] }),
    );
    expect([long!.side, long!.closedAt, long!.netPnl, long!.size]).toEqual(['long', '2026-11-20T10:01:10.000Z', '4.79', '1']);
    expect([short!.side, short!.openedAt, short!.netPnl, short!.size, short!.entryPrice]).toEqual([
      'short',
      '2026-11-20T10:01:10.000Z',
      '3.58',
      '2',
      '105',
    ]);
    expect(long!.fills.at(-1)).toMatchObject({
      fillId: 'f2',
      amount: '1',
      venueFee: '0.1',
      builderFee: '0.01',
      split: true,
      opening: false,
    });
    expect(short!.fills[0]).toMatchObject({ fillId: 'f2', amount: '2', venueFee: '0.2', builderFee: '0.02', split: true, opening: true });
  });
});

function sequence(...fills: UserVenueFill[]): UserVenueFill[] {
  const held = new Map<string, Amount>();
  return fills.map((f) => {
    const before = held.get(f.symbol) ?? a('0');
    held.set(f.symbol, f.side === 'buy' ? add(before, f.amount) : sub(before, f.amount));
    return { ...f, positionBefore: before };
  });
}
const pairing = sequence(
  fill({ fillId: 'p1', symbol: 'ETH-PERP', side: 'buy', price: a('2000'), amount: a('0.02'), filledAt: at('04:32:00') }),
  fill({ fillId: 'p2', symbol: 'ETH-PERP', side: 'buy', price: a('2001'), amount: a('0.03'), filledAt: at('04:33:00') }),
  fill({ fillId: 'q1', symbol: 'BTC-PERP', side: 'buy', price: a('90000'), amount: a('0.01'), filledAt: at('04:35:00') }),
  fill({
    fillId: 'p3',
    symbol: 'ETH-PERP',
    side: 'sell',
    price: a('2010'),
    amount: a('0.05'),
    realisedPnl: a('0.48'),
    filledAt: at('04:40:00'),
  }),
  fill({
    fillId: 'q2',
    symbol: 'BTC-PERP',
    side: 'sell',
    price: a('90100'),
    amount: a('0.01'),
    realisedPnl: a('1'),
    filledAt: at('04:45:00'),
  }),
  fill({ fillId: 's1', symbol: 'ETH-PERP', side: 'sell', price: a('2020'), amount: a('0.04'), filledAt: at('05:00:00') }),
  fill({ fillId: 's2', symbol: 'ETH-PERP', side: 'sell', price: a('2021'), amount: a('0.01'), filledAt: at('05:01:00') }),
  fill({
    fillId: 's3',
    symbol: 'ETH-PERP',
    side: 'buy',
    price: a('2000'),
    amount: a('0.03'),
    realisedPnl: a('0.6'),
    filledAt: at('05:17:00'),
  }),
  fill({
    fillId: 's4',
    symbol: 'ETH-PERP',
    side: 'buy',
    price: a('2000'),
    amount: a('0.02'),
    realisedPnl: a('0.42'),
    filledAt: at('05:17:01'),
  }),
);
const rowsOf = (trips: ReturnType<typeof roundTrips>) =>
  trips.map((t) => [t.symbol, t.side, t.largest, t.parts.map((p) => [p.fillId, p.opening])]);
const wanted = [
  [
    'ETH-PERP',
    'long',
    a('0.05'),
    [
      ['p1', true],
      ['p2', true],
      ['p3', false],
    ],
  ],
  [
    'BTC-PERP',
    'long',
    a('0.01'),
    [
      ['q1', true],
      ['q2', false],
    ],
  ],
  [
    'ETH-PERP',
    'short',
    a('0.05'),
    [
      ['s1', true],
      ['s2', true],
      ['s3', false],
      ['s4', false],
    ],
  ],
];

describe('trade journal: pairing from the position the venue names on each fill (#13682)', () => {
  it('the same lagged reads over the HTTP venue door pair the same rows: the position on each fill arrives as an Amount (#13794)', () => {
    const overWire = decodeVenueWire<UserVenueFill[]>(JSON.parse(JSON.stringify(encodeVenueWire(pairing.slice(0, -1)))));
    expect(overWire.map((f) => typeof f.positionBefore)).toEqual(overWire.map(() => 'bigint'));
    expect(rowsOf(roundTrips(overWire, new Map([['ETH-PERP', a('0.02')]])))).toEqual(wanted.slice(0, 2));
  });
});

describe('trade journal: the read and its own record', () => {
  const account = { venueId: 'hl-test', owner: '0x1111111111111111111111111111111111111111', subAccount: null };
  function venue(over: Partial<JournalVenue> = {}): JournalVenue {
    const asOf = at('10:10:00');
    const venueId = 'hl-test';
    return partial<JournalVenue>({
      venue: partial<UserVenueDescriptor>({ id: 'hl-test', displayName: 'TEST venue', proofLevel: 'simulator' }),
      markets: async () => ({
        venueId,
        asOf,
        value: [
          partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual' }),
          partial<UserVenueMarket>({ symbol: 'ETH-PERP', kind: 'perpetual' }),
          partial<UserVenueMarket>({ symbol: 'BTC-USDC', kind: 'spot' }),
        ],
      }),
      fills: async () => ({
        venueId,
        asOf,
        value: [
          ...btcFills,
          ...ethFills,
          fill({ fillId: 'spot', symbol: 'BTC-USDC', side: 'sell', price: a('100'), amount: a('1'), filledAt: at('10:01:00') }),
        ],
      }),
      positions: async () => ({ venueId, asOf, value: [partial<UserVenuePosition>({ symbol: 'ETH-PERP', side: 'long', size: a('1') })] }),
      orderHistory: async () => ({ venueId, asOf, value: btcOrders }),
      fundingPayments: async () => ({ venueId, asOf, value: btcFunding }),
      candles: async (symbol: string) => ({ venueId, asOf, value: symbol === 'BTC-PERP' ? btcCandles : ethCandles }),
      ...over,
    });
  }
  let clock = at('10:10:00');
  const deps = (v: JournalVenue, store = new InMemoryTradeJournalStore()) => ({
    venue: async () => v,
    account: async () => account,
    ownWallets: async () => [account],
    store,
    now: () => clock,
  });
  const input = { owner: account.owner, since: '2026-11-20T09:00:00.000Z', limit: 50 };
  async function answered(read: Promise<unknown>) {
    const outcome = await read.then(
      (journal) => ({ journal, refusal: null }),
      (err: unknown) => ({ journal: null, refusal: err instanceof Error ? err.message : String(err) }),
    );
    expect(outcome.refusal).toBeNull();
    return tradeJournalSchema.parse(outcome.journal);
  }

  it("a trade kept paired wrongly is replaced once the venue names each fill's position, with header and rows agreeing (#13682)", async () => {
    const store = new InMemoryTradeJournalStore();
    const asOf = at('05:20:00');
    const flat = { venueId: 'hl-test', asOf, value: [] };
    const read = (fills: readonly UserVenueFill[]) =>
      readTradeJournal(
        deps(
          venue({
            fills: async () => ({ venueId: 'hl-test', asOf, value: fills }),
            positions: async () => flat,
            candles: async () => flat,
          }),
          store,
        ),
        { ...input, since: '2026-11-20T04:00:00.000Z' },
        'user-1',
      );
    const before = await read(pairing.slice(0, -1).map(({ positionBefore: _p, ...f }) => f));
    expect(before.trades.map((t) => [t.symbol, t.side, t.size])).not.toEqual([
      ['ETH-PERP', 'long', '0.05'],
      ['BTC-PERP', 'long', '0.01'],
    ]);
    const after = await read(pairing);
    expect(after.trades.map((t) => [t.symbol, t.side, t.size, t.fillIds])).toEqual([
      ['ETH-PERP', 'short', '0.05', ['s1', 's2', 's3', 's4']],
      ['BTC-PERP', 'long', '0.01', ['q1', 'q2']],
      ['ETH-PERP', 'long', '0.05', ['p1', 'p2', 'p3']],
    ]);
    expect(after.trades.map((t) => t.realisedPnl)).toEqual(['1.02', '1', '0.48']);
    expect(after.totals.count).toBe(after.trades.length);
  });

  it('a venue with no funding history still lists every trade, its funding and net result named unknown, never 0 (#12905)', async () => {
    const notOffered = async () => {
      throw new VenueRefusalError({
        venueId: 'hl-test',
        code: 'not_offered',
        detail: 'TEST venue does not offer fundingPayments',
      } as never);
    };
    for (const v of [venue({ fundingPayments: undefined }), venue({ fundingPayments: notOffered })]) {
      const j = await answered(readTradeJournal(deps(v), input, 'user-1'));
      expect(j.trades.map((t) => [t.symbol, t.realisedPnl === null, t.funding, t.fundingPayments, t.netPnl, t.rMultiple])).toEqual([
        ['ETH-PERP', false, null, null, null, null],
        ['BTC-PERP', false, null, null, null, null],
      ]);
      expect(j.totals).toMatchObject({ count: 2, netPnl: '0', netUnknown: 2 });
    }
  });

  it("refuses a wallet the caller's own wallet never signed for through the door, reading and keeping nothing (#11222)", async () => {
    const store = new InMemoryTradeJournalStore();
    const read: string[] = [];
    const watched = venue({
      fills: async () => {
        read.push('fills');
        return { venueId: 'hl-test', asOf: at('10:10:00'), value: btcFills };
      },
    });
    const asked: unknown[] = [];
    const theirs = {
      ...deps(watched, store),
      ownWallets: async (userId: string, venueId: string) => {
        asked.push({ userId, venueId });
        return [{ owner: '0x2222222222222222222222222222222222222222', subAccount: null }];
      },
    };
    await expect(readTradeJournal(theirs, input, 'user-1')).rejects.toMatchObject({ code: 'trade.journal_wallet_not_own' });
    expect(asked).toEqual([{ userId: 'user-1', venueId: 'hl-test' }]);
    expect(read).toEqual([]);
    expect(store.rows.size).toBe(0);
  });

  describe("J-portfolio-18 #3 #15942: a minute the trade shares with the person's other trade reads from the venue's time-stamped prints", () => {
    const x = (hhmmss: string) => new Date(`2026-11-20T19:${hhmmss}Z`);
    const sharedFills = [
      fill({ fillId: 'l1', symbol: 'XJRN-PERP', side: 'buy', price: a('100'), amount: a('1'), filledAt: x('22:30.000') }),
      fill({
        fillId: 'l2',
        symbol: 'XJRN-PERP',
        side: 'sell',
        price: a('90.5'),
        amount: a('1'),
        filledAt: x('23:07.100'),
        realisedPnl: a('-9.5'),
      }),
      fill({ fillId: 's1', symbol: 'XJRN-PERP', side: 'buy', price: a('100'), amount: a('1'), filledAt: x('23:11.563') }),
      fill({ fillId: 's2', symbol: 'XJRN-PERP', side: 'buy', price: a('98'), amount: a('1'), filledAt: x('23:40.000') }),
      fill({
        fillId: 's3',
        symbol: 'XJRN-PERP',
        side: 'sell',
        price: a('102'),
        amount: a('1'),
        filledAt: x('24:10.000'),
        realisedPnl: a('3'),
      }),
      fill({
        fillId: 's4',
        symbol: 'XJRN-PERP',
        side: 'sell',
        price: a('104'),
        amount: a('1'),
        filledAt: x('24:30.000'),
        realisedPnl: a('5'),
      }),
    ];
    const minute = (mm: string, low: string, high: string): VenueCandle => ({
      openAt: x(`${mm}:00.000`),
      openPrice: a(low),
      highPrice: a(high),
      lowPrice: a(low),
      closePrice: a(high),
      baseVolume: a('1'),
    });
    const sharedCandles = [minute('22', '100', '100'), minute('23', '90.5', '100'), minute('24', '102', '104')];
    const printOf = (f: UserVenueFill) => ({
      tradeId: f.fillId,
      symbol: f.symbol,
      price: f.price,
      amount: f.amount,
      takerSide: f.side,
      tradedAt: f.filledAt,
    });
    const allPrints = sharedFills.map(printOf).reverse();
    const sharedVenue = (over: Partial<JournalVenue>) =>
      venue({
        markets: async () => ({
          venueId: 'hl-test',
          asOf: x('30:00.000'),
          value: [partial<UserVenueMarket>({ symbol: 'XJRN-PERP', kind: 'perpetual' })],
        }),
        fills: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: sharedFills }),
        positions: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: [] }),
        orderHistory: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: [] }),
        fundingPayments: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: [] }),
        candles: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: sharedCandles }),
        ...over,
      });
    const read = async (v: JournalVenue) => {
      clock = x('30:00.000');
      const j = await answered(readTradeJournal(deps(v), { owner: account.owner, since: '2026-11-20T19:00:00.000Z', limit: 50 }, 'user-1'));
      return Object.fromEntries(j.trades.map((t) => [t.fills[0]!.fillId, t.excursion]));
    };

    // Catches: the journal taking the 1-minute candle's low from the person's own earlier close in the minute a trade opened; every type and candle-only test passes while the figure is another trade's price.
    it('the scaled trade opened after the earlier 90.5 close reads its MAE at 98, its own lowest price while open', async () => {
      const ex = await read(sharedVenue({ trades: async () => ({ venueId: 'hl-test', asOf: x('30:00.000'), value: allPrints }) }));
      expect(ex.s1).toMatchObject({ complete: true, mae: { price: '98', perUnit: '1', usd: '2', pct: '1.01' }, mfe: { price: '104' } });
      expect(ex.l1).toMatchObject({ complete: true, mae: { price: '90.5' }, mfe: { price: '100' } });
    });
  });
});

describe('trade journal: the "keeping my rules" line (J-portfolio-19)', () => {
  const tripFills = (side: 'long' | 'short', exit: string): UserVenueFill[] => [
    fill({
      fillId: 'r1',
      venueClientOrderId: '0xentry',
      symbol: 'SOL-PERP',
      side: side === 'long' ? 'buy' : 'sell',
      price: a('100'),
      amount: a('1'),
      venueFee: a('0.1'),
      filledAt: at('10:00:10'),
    }),
    fill({
      fillId: 'r2',
      symbol: 'SOL-PERP',
      side: side === 'long' ? 'sell' : 'buy',
      price: a(exit),
      amount: a('1'),
      venueFee: a('0.1'),
      realisedPnl: side === 'long' ? sub(a(exit), a('100')) : sub(a('100'), a(exit)),
      filledAt: at('10:03:10'),
    }),
  ];
  const candles = (low: string, high: string, exit: string) => [
    candle('10:00', '99', '101'),
    candle('10:01', '99', '101'),
    candle('10:02', low, high),
    candle('10:03', exit, exit),
  ];

  it('a stop widened in place (the venue reports only where it stands now) and then hit is capped at the stop it was placed with (#13683)', async () => {
    const owner = '0x1111111111111111111111111111111111111111';
    const venueId = 'test-venue';
    const account = { venueId, owner, subAccount: null };
    const doorActions = new InMemoryPreparedActionStore();
    const took: VenueSubmitOutcome = { definite: true, accepted: true, venueRef: null, order: null, asOf: at('10:00:00') };
    const act = async (key: string, intent: VenueIntent, when: Date, outcome: VenueSubmitOutcome, cloid: string | null = null) => {
      const prepared = partial<PreparedVenueAction>({ venueId, account, intent, venueClientOrderId: cloid, builderFee: null });
      await doorActions.insertOnce('user-1', key, prepared, when);
      await doorActions.signOnce('user-1', key, { digest: '0x', signature: '0x', signedBy: owner } as never, when);
      await doorActions.recordOutcome('user-1', key, outcome);
    };
    await act(
      'order:sl',
      {
        kind: 'place_order',
        symbol: 'SOL-PERP',
        side: 'sell',
        type: 'market',
        amount: a('1'),
        price: a('80'),
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: 'sl',
        builderFee: null,
        trigger: { price: a('95'), source: 'mark', role: 'stop_loss' },
      } as VenueIntent,
      at('10:00:10'),
      took,
      '0xstop',
    );
    const move = (to: string): VenueIntent => ({
      kind: 'move_trigger',
      symbol: 'SOL-PERP',
      venueClientOrderId: '0xSTOP',
      triggerPrice: a(to),
      price: a(to),
    });
    await act(`trigger-move:${owner}:0xstop:90`, move('90'), at('10:01:00'), took);
    await act(`trigger-move:${owner}:0xstop:85`, move('85'), at('10:01:30'), {
      definite: true,
      accepted: false,
      refusal: { venueId, code: 'venue_rejected', detail: 'TEST refusal' } as never,
      asOf: at('10:01:30'),
    });

    const inPlace = trigger('SOL-PERP', 'sell', 'stop_loss', '90', at('10:00:10'), '0xentry');
    const stopOrder = { ...inPlace, order: { ...inPlace.order, venueClientOrderId: '0xstop' } };
    const asOf = at('10:10:00');
    const v = partial<JournalVenue>({
      venue: partial<UserVenueDescriptor>({ id: venueId, displayName: 'TEST venue', proofLevel: 'simulator' }),
      markets: async () => ({ venueId, asOf, value: [partial<UserVenueMarket>({ symbol: 'SOL-PERP', kind: 'perpetual' })] }),
      fills: async () => ({ venueId, asOf, value: tripFills('long', '92') }),
      positions: async () => ({ venueId, asOf, value: [] }),
      orderHistory: async () => ({ venueId, asOf, value: [stopOrder] }),
      fundingPayments: async () => ({ venueId, asOf, value: [] }),
      candles: async () => ({ venueId, asOf, value: candles('92', '100', '92') }),
    });
    const deps = {
      venue: async () => v,
      account: async () => account,
      ownWallets: async () => [account],
      store: new InMemoryTradeJournalStore(),
      now: () => asOf,
      doorActions,
    };
    const j = tradeJournalSchema.parse(await readTradeJournal(deps, { owner, since: at('09:00:00').toISOString(), limit: 10 }, 'user-1'));
    expect(j.trades).toHaveLength(1);
    const t = j.trades[0]!;
    expect(t.plannedStop).toBe('95');
    expect(t.rules).toEqual({ verdict: 'capped', netPnl: '-5.2', oneR: '5', widenedStop: '90', dailyLoss: null });
    expect(j.totals.rulesNetPnl).toBe('-5.2');
    expect(t.netPnl).toBe('-8.2');
  });
});
