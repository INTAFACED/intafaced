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
import {
  candlesCover,
  journalTrade,
  plannedLevels,
  readTradeJournal,
  roundTo,
  roundTrips,
  TradeJournalError,
  type JournalVenue,
} from './trade-journal.js';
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

/*
 * HAND-WORKED EXAMPLE 1, a long on BTC-PERP scaled into:
 *   10:00:30 buy 1 @ 100 (venue fee 0.05, builder fee 0.01), the entry order c-entry
 *   10:02:10 buy 1 @ 102 (venue fee 0.06)
 *   10:05:20 sell 2 @ 110 (venue fee 0.11), the venue's realised result 18
 *   funding: −0.5 booked at 10:04 on the long; one at 09:00 (before it opened) and one on ETH are not its own.
 * entry (100 + 102) / 2 = 101; exit 110; largest size 2; venue fees 0.22, builder fee 0.01;
 * net 18 − 0.22 − 0.01 − 0.5 = 17.27.
 * Opened with (attached to c-entry): stop 96, target 112. 1R = |101 − 96| × 2 = 10, so R = 17.27 / 10 = 1.727.
 * 1-minute candles 10:00 to 10:05 (each fill's minute holds its price): lowest 98 → MAE 3 a unit, 6 dollars, 2.97%;
 * highest 110.5 → MFE 9.5 a unit, 19 dollars, 9.41%. The 09:59 candle (90 to 120) is before the trade and not counted.
 * Disciplined: from entry, the 10:06 candle's high 113 reaches the target before any low reaches 96 (10:07, low 95):
 * (112 − 101) × 2 − 0.23 = 21.77.
 */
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
  // Moved later, while open: not the stop it opened with.
  trigger('BTC-PERP', 'sell', 'stop_loss', '100', at('10:03:00'), null),
];
const btcFunding = [
  payment('BTC-PERP', 'long', '-0.5', at('10:04:00')),
  payment('BTC-PERP', 'long', '-9', at('09:00:00')),
  payment('ETH-PERP', 'long', '-7', at('10:04:00')),
];

/*
 * HAND-WORKED EXAMPLE 2, a short on ETH-PERP opened by a flip:
 *   the account is long 1 before the read;
 *   10:06:00 sell 3 @ 50 (venue fee 0.3, realised 5 on the long): closes the long 1 (not journalled: it opened before the
 *            read) and opens short 2, the fee split by size 0.1 / 0.2;
 *   10:08:00 buy 2 @ 45 (venue fee 0.09, realised 10): closes the short;
 *   10:09:00 buy 1 @ 46: a new long, still open, not journalled.
 * entry 50; exit 45; size 2; fees 0.2 + 0.09 = 0.29; net 10 − 0.29 = 9.71. No stop or target: no R, no plan.
 * Candles 10:06 to 10:08: highest 51 → MAE 1 a unit, 2 dollars, 2%; lowest 44 → MFE 6, 12 dollars, 12%.
 */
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
  it('example 1: an entry and an add close as one long trade, its largest size 2', () => {
    const trips = roundTrips(btcFills, new Map());
    expect(trips).toHaveLength(1);
    expect(trips[0]!.side).toBe('long');
    expect(trips[0]!.largest).toBe(a('2'));
    expect(trips[0]!.parts.map((p) => [p.fillId, p.opening])).toEqual([
      ['b1', true],
      ['b2', true],
      ['b3', false],
    ]);
  });

  it('example 2: a flip closes the open long and opens a short, its fee split by size; an open trade is left out', () => {
    const trips = roundTrips(ethFills, new Map<string, Amount>([['ETH-PERP', a('1')]]));
    expect(trips).toHaveLength(1);
    expect(trips[0]!.side).toBe('short');
    expect(trips[0]!.parts.map((p) => [p.fillId, p.amount, p.venueFee, p.opening, p.split, p.realisedPnl])).toEqual([
      ['e1', a('2'), a('0.2'), true, true, null],
      ['e2', a('2'), a('0.09'), false, false, a('10')],
    ]);
  });

  it('a long one fill turns short is two trades at the same time, the fill, its fees and the realised result split by size', () => {
    // 10:00:10 buy 1 @ 100 (venue fee 0.1); 10:01:10 sell 3 @ 105 (venue fee 0.3, builder fee 0.03, realised 5);
    // 10:02:10 buy 2 @ 103 (venue fee 0.2, realised 4).
    // Long: buy 1 and 1 of the sell (fee 0.1, builder 0.01, realised 5): net 5 − 0.2 − 0.01 = 4.79.
    // Short: 2 of the sell (fee 0.2, builder 0.02) and the buy: net 4 − 0.4 − 0.02 = 3.58.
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

/*
 * As seen on the hosted beta: one market, several positions in a row, each opened and closed across several
 * fills, beside a trade on another market; a short closed by its own take-profit in two pieces. Each fill names the
 * venue's position before it (`positionBefore`), as the venue's own fills do.
 *   ETH long 0.05: buy 0.02 @ 2000 (04:32), buy 0.03 @ 2001 (04:33), sell 0.05 @ 2010 (04:40, realised 0.48)
 *   BTC long 0.01: buy 0.01 @ 90000 (04:35), sell 0.01 @ 90100 (04:45, realised 1)
 *   ETH short 0.05: sell 0.04 @ 2020 (05:00), sell 0.01 @ 2021 (05:01),
 *                   take-profit buy 0.03 @ 2000 (05:17:00, realised 0.6), buy 0.02 @ 2000 (05:17:01, realised 0.42)
 */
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
  it('positions opened and closed across several fills beside another market pair one row each, side, size and fills', () => {
    expect(rowsOf(roundTrips(pairing, new Map()))).toEqual(wanted);
  });

  it('a position read taken at another moment than the fills shifts nothing: the venue position on the fill wins', () => {
    // The take-profit's last fill not in the fills read yet while the position read already shows ETH flat: the start
    // worked from them is long 0.02. Paired from it, the first ETH fills closed a phantom long and the rows shifted.
    const lagged = pairing.slice(0, -1);
    expect(rowsOf(roundTrips(lagged, new Map([['ETH-PERP', a('0.02')]])))).toEqual(wanted.slice(0, 2));
    // The same start with fills that name no position: the shift this fixes, pinned so the guard above stays needed.
    const unnamed = lagged.map(({ positionBefore: _p, ...f }) => f);
    expect(rowsOf(roundTrips(unnamed, new Map([['ETH-PERP', a('0.02')]])))).not.toEqual(wanted.slice(0, 2));
  });

  it('the same lagged reads over the HTTP venue door pair the same rows: the position on each fill arrives as an Amount (#13794)', () => {
    // svc-trade reads the venue through its HTTP door (http-user-venue.ts), so each fill crosses the wire. A fill's
    // position before it once arrived as text: on the read taken while the position read already showed ETH flat, the
    // journal took that text for the position and its next sum threw "Cannot mix BigInt and other types".
    const overWire = decodeVenueWire<UserVenueFill[]>(JSON.parse(JSON.stringify(encodeVenueWire(pairing.slice(0, -1)))));
    expect(overWire.map((f) => typeof f.positionBefore)).toEqual(overWire.map(() => 'bigint'));
    expect(rowsOf(roundTrips(overWire, new Map([['ETH-PERP', a('0.02')]])))).toEqual(wanted.slice(0, 2));
  });

  it('a fill the read left out drops only the trade it falls in, never pairs across the gap', () => {
    const gap = pairing.filter((f) => f.fillId !== 's2');
    expect(rowsOf(roundTrips(gap, new Map()))).toEqual(wanted.slice(0, 2));
  });
});

describe('trade journal: every figure of a closed trade, against the hand-worked examples', () => {
  it('example 1: fills, entry, exit, size, fees, funding, net, the stop it opened with, R, MAE, MFE and the disciplined result', () => {
    const trip = roundTrips(btcFills, new Map())[0]!;
    const levels = plannedLevels(trip, btcOrders);
    // The stop moved to 100 at 10:03 is nearer the entry: a tightening, never a widening.
    expect(levels).toEqual({ stop: a('96'), target: a('112'), laterStops: [a('100')] });
    expect(journalTrade(trip, levels, { candles: btcCandles, funding: btcFunding })).toEqual({
      tradeId: 'b1',
      symbol: 'BTC-PERP',
      side: 'long',
      openedAt: '2026-11-20T10:00:30.000Z',
      closedAt: '2026-11-20T10:05:20.000Z',
      entryPrice: '101',
      exitPrice: '110',
      size: '2',
      fills: [
        {
          fillId: 'b1',
          filledAt: '2026-11-20T10:00:30.000Z',
          side: 'buy',
          price: '100',
          amount: '1',
          venueFee: '0.05',
          builderFee: '0.01',
          feeAsset: 'USDC',
          opening: true,
          split: false,
        },
        {
          fillId: 'b2',
          filledAt: '2026-11-20T10:02:10.000Z',
          side: 'buy',
          price: '102',
          amount: '1',
          venueFee: '0.06',
          builderFee: '0',
          feeAsset: 'USDC',
          opening: true,
          split: false,
        },
        {
          fillId: 'b3',
          filledAt: '2026-11-20T10:05:20.000Z',
          side: 'sell',
          price: '110',
          amount: '2',
          venueFee: '0.11',
          builderFee: '0',
          feeAsset: 'USDC',
          opening: false,
          split: false,
        },
      ],
      feeAsset: 'USDC',
      realisedPnl: '18',
      venueFees: '0.22',
      builderFees: '0.01',
      funding: '-0.5',
      fundingPayments: 1,
      netPnl: '17.27',
      plannedStop: '96',
      plannedTarget: '112',
      risk: '10',
      rMultiple: '1.727',
      rMissing: null,
      excursion: {
        interval: '1m',
        complete: true,
        mae: { price: '98', perUnit: '3', usd: '6', pct: '2.97' },
        mfe: { price: '110.5', perUnit: '9.5', usd: '19', pct: '9.41' },
      },
      disciplined: { exit: 'target', exitPrice: '112', netPnl: '21.77' },
      // 1R = |101 − 96| × 2 = 10; its stop was only tightened, so it kept its rules and counts what it made.
      rules: { verdict: 'kept', netPnl: '17.27', oneR: '10', widenedStop: null, dailyLoss: null },
      fillIds: ['b1', 'b2', 'b3'],
    });
  });

  it('example 2: a short opened with no stop reads no R; MAE is the high, MFE the low', () => {
    const trip = roundTrips(ethFills, new Map<string, Amount>([['ETH-PERP', a('1')]]))[0]!;
    const levels = plannedLevels(trip, [trigger('ETH-PERP', 'buy', 'stop_loss', '60', at('09:00:00'), null)]);
    expect(levels).toEqual({ stop: null, target: null, laterStops: [] });
    const t = journalTrade(trip, levels, { candles: ethCandles, funding: [] });
    expect([t.entryPrice, t.exitPrice, t.size, t.venueFees, t.realisedPnl, t.netPnl]).toEqual(['50', '45', '2', '0.29', '10', '9.71']);
    expect([t.risk, t.rMultiple, t.rMissing]).toEqual([null, null, 'no_stop_when_opened']);
    expect(t.excursion).toEqual({
      interval: '1m',
      complete: true,
      mae: { price: '51', perUnit: '1', usd: '2', pct: '2' },
      mfe: { price: '44', perUnit: '6', usd: '12', pct: '12' },
    });
    expect(t.disciplined).toEqual({ exit: 'no_plan', exitPrice: null, netPnl: null });
  });

  it('the stop it opened with: unattached, placed before the second fill; one placed after that is not', () => {
    const trip = roundTrips(btcFills, new Map())[0]!;
    expect(plannedLevels(trip, [trigger('BTC-PERP', 'sell', 'stop_loss', '97', at('10:01:00'), null)]).stop).toBe(a('97'));
    expect(plannedLevels(trip, [trigger('BTC-PERP', 'sell', 'stop_loss', '100', at('10:03:00'), null)]).stop).toBeNull();
  });

  it('an entry the venue filled in pieces keeps the stop and target placed after it; one placed after the next order is not its own', () => {
    // A market short of 3 filled at once in three pieces, as Hyperliquid reports them (one time, one client order id), and
    // a limit short of 3 whose pieces came minutes apart. Both bought back by another order at 10:05:20.
    const short = (entryId: string | null, times: readonly string[]) =>
      roundTrips(
        [
          ...times.map((t, i) =>
            fill({
              fillId: `p${i}`,
              venueClientOrderId: entryId,
              symbol: 'BTC-PERP',
              side: 'sell',
              price: a('100'),
              amount: a('1'),
              filledAt: at(t),
            }),
          ),
          fill({
            fillId: 'px',
            venueClientOrderId: 'c-exit',
            symbol: 'BTC-PERP',
            side: 'buy',
            price: a('98'),
            amount: a('3'),
            realisedPnl: a('6'),
            filledAt: at('10:05:20'),
          }),
        ],
        new Map(),
      )[0]!;
    const orders = [
      trigger('BTC-PERP', 'buy', 'stop_loss', '104', at('10:00:33'), null),
      trigger('BTC-PERP', 'buy', 'take_profit', '90', at('10:00:34'), null),
    ];
    const atOnce = ['10:00:30', '10:00:30', '10:00:30'];
    for (const trip of [
      short('c-entry', atOnce),
      // An order sent without a client order id (from another app): its pieces share their time.
      short(null, atOnce),
      short('c-entry', ['10:00:30', '10:00:31', '10:02:00']),
    ]) {
      const levels = plannedLevels(trip, orders);
      expect(levels).toEqual({ stop: a('104'), target: a('90'), laterStops: [] });
      // 1R = |100 − 104| × 3 = 12; R = 6 / 12.
      const t = journalTrade(trip, levels, { candles: [], funding: [] });
      expect([t.plannedStop, t.risk, t.rMultiple, t.rMissing]).toEqual(['104', '12', '0.5', null]);
    }
    const late = [trigger('BTC-PERP', 'buy', 'stop_loss', '104', at('10:05:21'), null)];
    expect(plannedLevels(short('c-entry', atOnce), late).stop).toBeNull();
  });

  it('candles missing are "incomplete": no MAE or MFE in place of a figure, never 0', () => {
    const trip = roundTrips(btcFills, new Map())[0]!;
    // The venue no longer holds the 10:00 minute; or its 10:05 candle does not hold the exit fill's price.
    const gone = btcCandles.filter((c) => c.openAt.getTime() >= at('10:01:00').getTime());
    const short = btcCandles.map((c) => (c.openAt.getTime() === at('10:05:00').getTime() ? candle('10:05', '108', '109') : c));
    for (const candles of [gone, short, []]) {
      expect(candlesCover(trip, candles)).toBe(false);
      expect(journalTrade(trip, { stop: a('96'), target: null }, { candles, funding: [] }).excursion).toEqual({
        interval: '1m',
        complete: false,
        mae: null,
        mfe: null,
      });
    }
  });

  it('a closing fill the venue reports no realised result for leaves the net and R named unknown, never 0', () => {
    const fills = btcFills.map((f) => (f.fillId === 'b3' ? { ...f, realisedPnl: null } : f));
    const t = journalTrade(roundTrips(fills, new Map())[0]!, { stop: a('96'), target: null }, { candles: btcCandles, funding: [] });
    expect([t.realisedPnl, t.netPnl, t.risk, t.rMultiple, t.rMissing]).toEqual([null, null, '10', null, 'no_result']);
  });

  it('a stop at the entry makes 1R zero: no R, named as such, never a division by zero', () => {
    const trip = roundTrips(btcFills, new Map())[0]!;
    const read = { candles: btcCandles, funding: [] };
    const { entryPrice } = journalTrade(trip, { stop: null, target: null }, read);
    const t = journalTrade(trip, { stop: a(entryPrice), target: null }, read);
    expect([t.risk, t.rMultiple, t.rMissing]).toEqual(['0', null, 'stop_at_entry']);
  });

  it('a short whose stop and target are both reached in one candle leaves at the stop; R is negative on a loss', () => {
    // Short 1 @ 50 at 10:00:10, stop 52, target 45; bought back @ 51 at 10:01:30 (no fees, realised −1).
    // net −1, 1R 2 → R −0.5. The 10:02 candle (44 to 53) reaches both: the stop, (50 − 52) × 1 = −2.
    const fills = [
      fill({
        fillId: 's1',
        venueClientOrderId: 'x',
        symbol: 'SOL-PERP',
        side: 'sell',
        price: a('50'),
        amount: a('1'),
        filledAt: at('10:00:10'),
      }),
      fill({
        fillId: 's2',
        symbol: 'SOL-PERP',
        side: 'buy',
        price: a('51'),
        amount: a('1'),
        realisedPnl: a('-1'),
        filledAt: at('10:01:30'),
      }),
    ];
    const trip = roundTrips(fills, new Map())[0]!;
    const t = journalTrade(
      trip,
      { stop: a('52'), target: a('45') },
      { candles: [candle('10:00', '49', '50.5'), candle('10:01', '50', '51.5'), candle('10:02', '44', '53')], funding: [] },
    );
    expect([t.netPnl, t.rMultiple, t.excursion.mae?.perUnit, t.excursion.mfe?.perUnit]).toEqual(['-1', '-0.5', '1.5', '1']);
    expect(t.disciplined).toEqual({ exit: 'stop', exitPrice: '52', netPnl: '-2' });
  });

  it('neither level reached yet is unresolved, never guessed', () => {
    const trip = roundTrips(btcFills, new Map())[0]!;
    expect(journalTrade(trip, { stop: a('90'), target: a('200') }, { candles: btcCandles, funding: [] }).disciplined).toEqual({
      exit: 'unresolved',
      exitPrice: null,
      netPnl: null,
    });
  });

  it('R rounds to four places, half away from zero', () => {
    expect(roundTo(a('1.23455'), 4)).toBe(a('1.2346'));
    expect(roundTo(a('-1.23455'), 4)).toBe(a('-1.2346'));
    expect(roundTo(a('2.00004'), 4)).toBe(a('2'));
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
  /** The journal a read answered, its refusal's words failing the test's own check, so no refusal passes as a journal. */
  async function answered(read: Promise<unknown>) {
    const outcome = await read.then(
      (journal) => ({ journal, refusal: null }),
      (err: unknown) => ({ journal: null, refusal: err instanceof Error ? err.message : String(err) }),
    );
    expect(outcome.refusal).toBeNull();
    return tradeJournalSchema.parse(outcome.journal);
  }

  it('returns every closed perpetual trade, newest closed first, with the actual and disciplined totals', async () => {
    const j = tradeJournalSchema.parse(await readTradeJournal(deps(venue()), input, 'user-1'));
    expect(j.trades.map((t) => [t.symbol, t.netPnl, t.source, t.storedAt])).toEqual([
      ['ETH-PERP', '9.71', 'venue', '2026-11-20T10:10:00.000Z'],
      ['BTC-PERP', '17.27', 'venue', '2026-11-20T10:10:00.000Z'],
    ]);
    expect(j.totals).toEqual({
      count: 2,
      netPnl: '26.98',
      netUnknown: 0,
      disciplinedCount: 1,
      actualNetPnlOfDisciplined: '17.27',
      disciplinedNetPnl: '21.77',
      // No rule broken on either trade: the rules line is what they made.
      rulesNetPnl: '26.98',
    });
    expect(j.venue).toEqual({ id: 'hl-test', name: 'TEST venue', test: true });
  });

  it('a trade stays whole from the record after the venue stops returning its fills and candles, with the time it was stored', async () => {
    const store = new InMemoryTradeJournalStore();
    clock = at('10:10:00');
    const first = await readTradeJournal(deps(venue(), store), input, 'user-1');
    clock = at('10:20:00');
    const empty = { venueId: 'hl-test', asOf: at('10:20:00'), value: [] };
    const later = await readTradeJournal(
      deps(venue({ fills: async () => empty, candles: async () => empty, fundingPayments: async () => empty }), store),
      input,
      'user-1',
    );
    expect(later.trades.map((t) => t.source)).toEqual(['record', 'record']);
    expect(later.trades.map(({ source: _s, ...t }) => t)).toEqual(first.trades.map(({ source: _s, ...t }) => t));
    expect(later.trades[0]!.storedAt).toBe('2026-11-20T10:10:00.000Z');
    clock = at('10:10:00');
  });

  it('a trade first kept with its candles missing is completed once a later read has them; a complete one never changes', async () => {
    const store = new InMemoryTradeJournalStore();
    clock = at('10:10:00');
    const none = { venueId: 'hl-test', asOf: at('10:10:00'), value: [] };
    const first = await readTradeJournal(deps(venue({ candles: async () => none }), store), input, 'user-1');
    expect(first.trades.map((t) => t.excursion.complete)).toEqual([false, false]);
    clock = at('10:11:00');
    const second = await readTradeJournal(deps(venue(), store), input, 'user-1');
    expect(second.trades.map((t) => [t.excursion.complete, t.storedAt])).toEqual([
      [true, '2026-11-20T10:11:00.000Z'],
      [true, '2026-11-20T10:11:00.000Z'],
    ]);
    clock = at('10:12:00');
    const third = await readTradeJournal(deps(venue({ candles: async () => none }), store), input, 'user-1');
    expect(third.trades).toEqual(second.trades);
    clock = at('10:10:00');
  });

  it('a trade kept complete is not worked again: a later read asks the venue for no candles', async () => {
    const store = new InMemoryTradeJournalStore();
    clock = at('10:10:00');
    const first = await readTradeJournal(deps(venue(), store), input, 'user-1');
    expect(first.trades.map((t) => t.excursion.complete)).toEqual([true, true]);
    const asked: string[] = [];
    const counting = venue({
      candles: async (symbol: string) => {
        asked.push(symbol);
        return { venueId: 'hl-test', asOf: at('10:11:00'), value: symbol === 'BTC-PERP' ? btcCandles : ethCandles };
      },
    });
    clock = at('10:11:00');
    const again = await readTradeJournal(deps(counting, store), input, 'user-1');
    expect(asked).toEqual([]);
    expect(again.trades).toEqual(first.trades);
    clock = at('10:10:00');
  });

  it('a trade kept complete but with other fills is worked again and replaced, never reused (#13682)', async () => {
    const store = new InMemoryTradeJournalStore();
    clock = at('10:10:00');
    const first = await readTradeJournal(deps(venue(), store), input, 'user-1');
    const [rows] = [...store.rows.values()];
    const right = first.trades[0]!;
    const stored = rows!.get(right.tradeId)!;
    rows!.set(right.tradeId, { ...stored, trade: { ...stored.trade, fillIds: [...stored.trade.fillIds, 'paired-wrongly'] } });
    const asked: string[] = [];
    const counting = venue({
      candles: async (symbol: string) => {
        asked.push(symbol);
        return { venueId: 'hl-test', asOf: at('10:11:00'), value: symbol === 'BTC-PERP' ? btcCandles : ethCandles };
      },
    });
    clock = at('10:11:00');
    const again = await readTradeJournal(deps(counting, store), input, 'user-1');
    expect(asked).toContain(right.symbol);
    expect(again.trades.find((t) => t.tradeId === right.tradeId)!.fillIds).toEqual(right.fillIds);
    clock = at('10:10:00');
  });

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
    // A read before this fix: the take-profit's last fill not in the fills yet, the position read already flat, no
    // position named on the fills. It kept phantom rows.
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

  it('a trade closed by a flipping fill stays kept when a later read starts after its opening fill', async () => {
    const store = new InMemoryTradeJournalStore();
    const asOf = at('05:20:00');
    const flat = { venueId: 'hl-test', asOf, value: [] };
    // ETH long 1 (buy at 05:00), a sell of 3 at 05:05 closes it and opens a short 2, a buy of 2 at 05:10 closes that.
    const all = sequence(
      fill({ fillId: 'l1', symbol: 'ETH-PERP', side: 'buy', price: a('2000'), amount: a('1'), filledAt: at('05:00:00') }),
      fill({
        fillId: 'x',
        symbol: 'ETH-PERP',
        side: 'sell',
        price: a('2010'),
        amount: a('3'),
        realisedPnl: a('10'),
        filledAt: at('05:05:00'),
      }),
      fill({
        fillId: 'k2',
        symbol: 'ETH-PERP',
        side: 'buy',
        price: a('2005'),
        amount: a('2'),
        realisedPnl: a('10'),
        filledAt: at('05:10:00'),
      }),
    );
    const read = (since: string) =>
      readTradeJournal(
        deps(
          venue({
            fills: async (_account, from) => ({ venueId: 'hl-test', asOf, value: all.filter((f) => f.filledAt >= from) }),
            positions: async () => flat,
            candles: async () => flat,
          }),
          store,
        ),
        { ...input, since },
        'user-1',
      );
    const whole = (await read('2026-11-20T04:00:00.000Z')).trades.map((t) => [t.tradeId, t.side, t.fillIds]);
    expect(whole).toEqual([
      ['x', 'short', ['x', 'k2']],
      ['l1', 'long', ['l1', 'x']],
    ]);
    // Read from after the long's opening fill: the flip is the short's opening fill alone in this read, and the long it
    // closed still lists whole, from the record.
    const later = await read('2026-11-20T05:01:00.000Z');
    expect(later.trades.map((t) => [t.tradeId, t.side, t.fillIds, t.source])).toEqual([
      ['x', 'short', ['x', 'k2'], 'venue'],
      ['l1', 'long', ['l1', 'x'], 'record'],
    ]);
    expect((await read('2026-11-20T04:00:00.000Z')).trades.map((t) => [t.tradeId, t.side, t.fillIds])).toEqual(whole);
  });

  it('limit keeps the newest closed trades', async () => {
    const j = await readTradeJournal(deps(venue()), { ...input, limit: 1 }, 'user-1');
    expect(j.trades.map((t) => t.symbol)).toEqual(['ETH-PERP']);
  });

  it('refuses a start outside the last 90 days or in the future', async () => {
    for (const since of ['2026-08-01T00:00:00.000Z', '2026-11-21T00:00:00.000Z'])
      await expect(readTradeJournal(deps(venue()), { ...input, since }, 'user-1')).rejects.toMatchObject({
        code: 'trade.journal_request_invalid',
      });
  });

  it('a venue with no candles, or one that refuses, is unavailable, never an empty journal', async () => {
    await expect(readTradeJournal(deps(venue({ candles: undefined })), input, 'user-1')).rejects.toMatchObject({
      code: 'trade.journal_unavailable',
    });
    const fundingDown = venue({
      fundingPayments: async () => {
        throw new VenueRefusalError({ venueId: 'hl-test', code: 'venue_unavailable', detail: 'the venue did not answer' } as never);
      },
    });
    await expect(readTradeJournal(deps(fundingDown), input, 'user-1')).rejects.toBeInstanceOf(VenueRefusalError);
    const down = venue({
      fills: async () => {
        throw new VenueRefusalError({ venueId: 'hl-test', code: 'venue_unavailable', detail: 'the venue did not answer' } as never);
      },
    });
    await expect(readTradeJournal(deps(down), input, 'user-1')).rejects.toBeInstanceOf(VenueRefusalError);
    expect(TradeJournalError).toBeDefined();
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

  it('a trade first kept with its funding unknown is completed once a later read has it; a complete one never changes', async () => {
    const store = new InMemoryTradeJournalStore();
    clock = at('10:10:00');
    const first = await answered(readTradeJournal(deps(venue({ fundingPayments: undefined }), store), input, 'user-1'));
    expect(first.trades.map((t) => t.funding)).toEqual([null, null]);
    clock = at('10:11:00');
    const second = await answered(readTradeJournal(deps(venue(), store), input, 'user-1'));
    expect(second.trades.map((t) => [t.netPnl, t.storedAt])).toEqual([
      ['9.71', '2026-11-20T10:11:00.000Z'],
      ['17.27', '2026-11-20T10:11:00.000Z'],
    ]);
    clock = at('10:12:00');
    const third = await answered(readTradeJournal(deps(venue({ fundingPayments: undefined }), store), input, 'user-1'));
    expect(third.trades).toEqual(second.trades);
    clock = at('10:10:00');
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
      // The caller's own wallet signed for another account only; the named owner is someone else's wallet.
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

  it('reads and keeps the journal of a wallet whose owner signature the caller gave through the door', async () => {
    const store = new InMemoryTradeJournalStore();
    const own = {
      ...deps(venue(), store),
      ownWallets: async () => [{ owner: account.owner.toUpperCase().replace('0X', '0x'), subAccount: null }],
    };
    const j = await readTradeJournal(own, input, 'user-1');
    expect(j.trades.length).toBeGreaterThan(0);
    expect(store.rows.size).toBe(1);
  });
});

/*
 * HAND-WORKED "KEEPING MY RULES" EXAMPLES (J-portfolio-19), each a long on SOL-PERP of 1 @ 100, fees 0.1 on each of its
 * two fills (0.2 in all), opened with a stop at 95 attached to its entry order: 1R = |100 − 95| × 1 = 5, so minus 1R less
 * its fees is −5 − 0.2 = −5.2.
 *   widened, lost:  the stop moved to 90 at 10:01; the 10:02 candle's low 92 reaches 95; sold @ 92: net −8.2. Capped −5.2.
 *   widened, won:   the stop moved to 90; the 10:02 low 94 reaches 95; sold @ 108: net 7.8. Stopped −5.2, not 7.8.
 *   widened, never reached: the stop moved to 90; lows stay at 97; sold @ 104: net 3.8. Counts 3.8.
 *   warned at open: its entry order carries the daily loss limit's warning (limit 20, lost 25.5): left out, 0.
 *   no stop: net 3.8, counts 3.8.
 * And a short of 1 @ 100, stop 105 moved to 110, the 10:02 high 106 reaching 105, bought back @ 97: net 2.8. Stopped −5.2.
 */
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
      // The venue's realised result on the close: (exit − 100) × 1, the other way on a short.
      realisedPnl: side === 'long' ? sub(a(exit), a('100')) : sub(a('100'), a(exit)),
      filledAt: at('10:03:10'),
    }),
  ];
  const trip = (side: 'long' | 'short', exit: string) => roundTrips(tripFills(side, exit), new Map())[0]!;
  // The closing minute's candle is the close's own print, so the candles hold every fill.
  const candles = (low: string, high: string, exit: string) => [
    candle('10:00', '99', '101'),
    candle('10:01', '99', '101'),
    candle('10:02', low, high),
    candle('10:03', exit, exit),
  ];
  const stops = (side: 'long' | 'short', first: string, moved: string | null) => {
    const close = side === 'long' ? 'sell' : 'buy';
    return [
      trigger('SOL-PERP', close, 'stop_loss', first, at('10:00:10'), '0xentry'),
      ...(moved ? [trigger('SOL-PERP', close, 'stop_loss', moved, at('10:01:00'), null)] : []),
    ];
  };
  const rules = (side: 'long' | 'short', exit: string, c: VenueCandle[], orders: UserVenueOrderRecord[], warned = null as never) => {
    const t = trip(side, exit);
    return journalTrade(t, plannedLevels(t, orders), { candles: c, funding: [], warned }).rules;
  };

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
    // Placed at 95 with the entry, then moved in place to 90 (a widened stop); a later move the venue refused counts nothing.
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

    // The venue's history holds one stop order, at its trigger now (90), placed when it was first placed. The price fell
    // through the first stop (95) to 92 and the trade closed there: minus 1R (5) less fees (0.2).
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

  it('a widened stop that lost more than 1R is capped at its first stop: minus 1R less its fees', () => {
    const r = rules('long', '92', candles('92', '100', '92'), stops('long', '95', '90'));
    expect(r).toEqual({ verdict: 'capped', netPnl: '-5.2', oneR: '5', widenedStop: '90', dailyLoss: null });
  });

  it('a widened stop that won after its price crossed the first stop counts as stopped there, not its profit', () => {
    expect(trip('long', '108').parts.length).toBe(2);
    expect(rules('long', '108', candles('94', '108', '108'), stops('long', '95', '90'))).toEqual({
      verdict: 'stopped',
      netPnl: '-5.2',
      oneR: '5',
      widenedStop: '90',
      dailyLoss: null,
    });
    expect(rules('short', '97', candles('97', '106', '97'), stops('short', '105', '110'))).toMatchObject({
      verdict: 'stopped',
      netPnl: '-5.2',
    });
  });

  it('a widened stop whose first stop was never reached, a trade with no stop, and one that kept its stop count what they made', () => {
    expect(rules('long', '104', candles('97', '104', '104'), stops('long', '95', '90'))).toMatchObject({
      verdict: 'widened_unreached',
      netPnl: '3.8',
    });
    expect(rules('long', '104', candles('92', '104', '104'), [])).toEqual({
      verdict: 'no_stop',
      netPnl: '3.8',
      oneR: null,
      widenedStop: null,
      dailyLoss: null,
    });
    // Reached its own stop's level but the stop was never moved: what it made stands.
    expect(rules('long', '94', candles('94', '100', '94'), stops('long', '95', null))).toMatchObject({ verdict: 'kept', netPnl: '-6.2' });
  });

  it('a widened stop with its candles missing, or a close with no realised result, is incomplete: null, never guessed', () => {
    // No candle for the closing minute: whether the first stop was reached cannot be read.
    const gap = [candle('10:00', '99', '101'), candle('10:01', '99', '101'), candle('10:02', '92', '100')];
    expect(rules('long', '92', gap, stops('long', '95', '90'))).toMatchObject({ verdict: 'incomplete', netPnl: null, widenedStop: '90' });
    const t = roundTrips(
      trip('long', '104').parts.map((p) => ({
        ...fill({ fillId: p.fillId, symbol: 'SOL-PERP', side: p.side, price: p.price, amount: p.amount, filledAt: p.filledAt }),
      })),
      new Map(),
    )[0]!;
    expect(journalTrade(t, plannedLevels(t, []), { candles: candles('97', '104', '104'), funding: [] }).rules).toMatchObject({
      verdict: 'incomplete',
      netPnl: null,
    });
  });

  it("a trade opened on an order warned by the daily loss limit counts 0, with the warning's figures", () => {
    const warned = { venueClientOrderId: '0xentry', asset: 'USDC', limit: a('20'), loss: a('25.5'), warnedAt: at('10:00:05') };
    expect(rules('long', '108', candles('94', '108', '108'), stops('long', '95', '90'), warned as never)).toEqual({
      verdict: 'left_out',
      netPnl: '0',
      oneR: '5',
      widenedStop: '90',
      dailyLoss: { limit: '20', loss: '25.5', asset: 'USDC', warnedAt: '2026-11-20T10:00:05.000Z' },
    });
  });

  it('the read matches a warning to the trade whose opening fill carries its order id, and totals the rules line', async () => {
    const account = { venueId: 'hl-test', owner: '0x1111111111111111111111111111111111111111', subAccount: null };
    const asOf = at('10:10:00');
    const venueId = 'hl-test';
    const v = partial<JournalVenue>({
      venue: partial<UserVenueDescriptor>({ id: venueId, displayName: 'TEST venue', proofLevel: 'simulator' }),
      markets: async () => ({ venueId, asOf, value: [partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual' })] }),
      fills: async () => ({ venueId, asOf, value: btcFills }),
      positions: async () => ({ venueId, asOf, value: [] }),
      orderHistory: async () => ({ venueId, asOf, value: btcOrders }),
      fundingPayments: async () => ({ venueId, asOf, value: btcFunding }),
      candles: async () => ({ venueId, asOf, value: btcCandles }),
    });
    const seen: unknown[] = [];
    const j = tradeJournalSchema.parse(
      await readTradeJournal(
        {
          venue: async () => v,
          account: async () => account,
          ownWallets: async () => [account],
          store: new InMemoryTradeJournalStore(),
          now: () => asOf,
          warned: async (key) => {
            seen.push(key);
            // The add (c-add) was warned: an opening order of the trade, so the whole trade is left out.
            return [{ venueClientOrderId: 'C-ADD', asset: 'USDC', limit: a('20'), loss: a('21'), warnedAt: at('10:02:00') }];
          },
        },
        { owner: account.owner, since: '2026-11-20T09:00:00.000Z', limit: 50 },
        'user-1',
      ),
    );
    expect(seen).toEqual([{ userId: 'user-1', venueId, owner: account.owner }]);
    expect(j.trades[0]!.rules).toMatchObject({ verdict: 'left_out', netPnl: '0' });
    expect(j.totals).toMatchObject({ netPnl: '17.27', rulesNetPnl: '0' });
  });
});

/*
 * As seen on the beta's test network: six ETH round trips, flat to flat, several opened or closed in pieces
 * filled in one millisecond. The venue's trade ids are not in the order it filled those pieces, so they reach the journal
 * in any order; each still names the position before it. Every round trip is a row.
 */
describe('one order filled in pieces in one millisecond', () => {
  const t = (hhmmss: string) => new Date(`2026-12-05T${hhmmss}.000Z`);
  let n = 0;
  const piece = (side: 'buy' | 'sell', amount: string, price: string, when: string) =>
    fill({ fillId: `f${++n}`, symbol: 'ETH-PERP', side, price: a(price), amount: a(amount), filledAt: t(when) });
  const executed = sequence(
    piece('sell', '0.03', '1303.9', '19:46:51'),
    piece('buy', '0.0092', '1296.4', '19:51:00'),
    piece('buy', '0.0208', '1297.2', '19:51:00'),
    piece('sell', '0.03', '1315.1', '20:24:02'),
    piece('buy', '0.0061', '1316.9', '20:24:28'),
    piece('buy', '0.0091', '1317.1', '20:24:28'),
    piece('buy', '0.0148', '1317.5', '20:24:28'),
    piece('buy', '0.03', '1315.0', '20:50:38'),
    piece('sell', '0.03', '1322.9', '21:03:33'),
    piece('buy', '0.009', '1328.0', '21:14:40'),
    piece('buy', '0.015', '1328.8', '21:14:40'),
    piece('buy', '0.006', '1329.0', '21:14:40'),
    piece('sell', '0.009', '1329.3', '21:20:29'),
    piece('sell', '0.021', '1329.2', '21:20:29'),
    piece('buy', '0.03', '1334.7', '21:30:12'),
    piece('sell', '0.009', '1332.2', '21:58:40'),
    piece('sell', '0.021', '1331.9', '21:58:40'),
    piece('buy', '0.0089', '1343.0', '22:03:14'),
    piece('buy', '0.0211', '1343.3', '22:03:14'),
    piece('sell', '0.03', '1341.7', '22:03:34'),
  );
  // Each millisecond's pieces handed over last first, as trade ids out of execution order may sort them.
  const shuffled = [...executed].sort(
    (x, y) => x.filledAt.getTime() - y.filledAt.getTime() || Number(y.fillId.slice(1)) - Number(x.fillId.slice(1)),
  );
  const flat = new Map([['ETH-PERP', a('0')]]);

  it('pairs every round trip, whatever order the pieces arrive in', () => {
    const trips = roundTrips(shuffled, flat);
    expect(trips.map((r) => [r.side, r.openedAt.toISOString().slice(11, 19), r.closedAt.toISOString().slice(11, 19)])).toEqual([
      ['short', '19:46:51', '19:51:00'],
      ['short', '20:24:02', '20:24:28'],
      ['long', '20:50:38', '21:03:33'],
      ['long', '21:14:40', '21:20:29'],
      ['long', '21:30:12', '21:58:40'],
      ['long', '22:03:14', '22:03:34'],
    ]);
    expect(trips.map((r) => r.largest)).toEqual(trips.map(() => a('0.03')));
    expect(trips.flatMap((r) => r.parts.map((p) => p.fillId)).sort()).toEqual(executed.map((f) => f.fillId).sort());
  });

  it('pairs them the same as in the order they filled', () => {
    expect(roundTrips(shuffled, flat)).toEqual(roundTrips(executed, flat));
  });

  it('keeps the order given where a piece names no position before it', () => {
    const unnamed = shuffled.map(({ positionBefore: _p, ...f }) => f);
    expect(roundTrips(unnamed, flat).length).toBeGreaterThan(0);
  });

  /*
   * As fast-check found it: BTC 0 → 3, then three pieces in one millisecond (3 → 2, 2 → 0, 0 → -1), then a
   * flip to +4. The 2 → 0 piece never reaches the journal. Only the long trade it falls in is lost; the short 0 → -1,
   * closed by the flip, is a row whichever order the two pieces left arrive in.
   */
  // Catches: one millisecond's pieces left unchained when one of them is missing, so the position resets mid-group and a trade the missing fill is no part of drops from the journal; types and the in-order tests miss it, since only the arrival order exposes it.
  it('a piece missing from inside one millisecond drops only the trade it falls in', () => {
    const btc = (fillId: string, side: 'buy' | 'sell', amount: string, when: string) =>
      fill({ fillId, symbol: 'BTC-PERP', side, price: a('90000'), amount: a(amount), filledAt: t(when) });
    const run = sequence(
      btc('b1', 'buy', '3', '23:00:00'),
      btc('b2', 'sell', '1', '23:00:05'),
      btc('b3', 'sell', '2', '23:00:05'),
      btc('b4', 'sell', '1', '23:00:05'),
      btc('b5', 'buy', '5', '23:00:09'),
    );
    const left = run.filter((f) => f.fillId !== 'b3');
    const swapped = [left[0]!, left[2]!, left[1]!, left[3]!];
    for (const fills of [left, swapped]) {
      const trips = roundTrips(fills, new Map([['BTC-PERP', a('0')]]));
      expect(trips.map((r) => [r.side, r.tradeId, r.parts.map((p) => `${p.fillId}:${p.amount}`)])).toEqual([
        ['short', 'b4', [`b4:${a('1')}`, `b5:${a('1')}`]],
      ]);
    }
  });
});
