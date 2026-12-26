import { expect, it } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/plain';
import { madeBy } from '../../ui/columns/made';
import type { Order, Outcome, Past } from '../../plug';
import { tradesOf } from '../trades-of';
import { byOrder, endOf, openOf, recordsOf } from './record';

// TEST figures throughout.
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 10, minute)).toISOString();
const fill = (order: string, n: number, minute: number, one: Partial<VenueFill>): VenueFill =>
  ({
    fillId: `${order}:${n}`,
    venueClientOrderId: order,
    symbol: 'SOL-PERP',
    side: 'sell',
    role: 'taker',
    feeAsset: 'USDC',
    realisedPnl: null,
    filledAt: at(minute),
    ...one,
  }) as VenueFill;
const fills = [
  fill('0xOpen', 1, 1, {
    side: 'buy',
    price: '60',
    amount: '2',
    positionBefore: '0',
    venueFee: '0.054',
    builderFee: '0.012',
    realisedPnl: '0',
  }),
  fill('0xhalf', 1, 5, {
    price: '59.9',
    amount: '0.4',
    positionBefore: '2',
    venueFee: '0.0108',
    builderFee: '0.0024',
    realisedPnl: '-0.04',
  }),
  fill('0xhalf', 2, 6, {
    price: '59.8',
    amount: '0.6',
    positionBefore: '1.6',
    venueFee: '0.0162',
    builderFee: '0.0036',
    realisedPnl: '-0.12',
  }),
  fill('0xlast', 1, 9, { price: '59.95', amount: '1', positionBefore: '1', venueFee: '0.027', builderFee: '0.006', realisedPnl: '-0.05' }),
];
const paid = [{ paymentId: 'p', symbol: 'SOL-PERP', amount: '-0.01', periodAt: at(8) } as VenueFundingPayment];
const trades = tradesOf(fills, paid);
const wholeOf = (market: string, when: number) => trades.find((one) => one.market === market && one.closedAt === when)?.result ?? null;
const accepted = (filled: string, ...orders: string[]): Outcome => ({ result: 'accepted', filled, price: null, orders, protected: false });

// Catches: a receipt that shows the size of the last part as if it were the result, and a loss of the last part told as that of the trade.
it('tells each order by itself, and the whole trade where it ended', () => {
  const [last, half, open] = recordsOf(fills, [], wholeOf);
  expect(open).toMatchObject({
    id: '0xOpen',
    did: 'opened',
    size: '2',
    price: '60',
    brings: null,
    whole: null,
    fee: { amount: '0.066', asset: 'USDC' },
  });
  // 0.16 lost by the price and 0.033 paid. The time is that of its last part.
  expect(half).toMatchObject({
    did: 'made smaller',
    size: '1',
    price: '59.84',
    brings: '-0.193',
    whole: null,
    at: Date.parse(at(6)),
    from: Date.parse(at(5)),
  });
  // 0.21 by the price, 0.132 in fees, 0.01 funding.
  expect(last).toMatchObject({ did: 'closed', size: '1', brings: '-0.083', whole: '-0.352' });

  const all = recordsOf(fills, [], wholeOf);
  expect(madeBy(all, accepted('1', '0xLAST'))).toMatchObject({ amount: '-0.352', whole: true, alone: '-0.083', at: Date.parse(at(9)) });
  expect(madeBy(all, accepted('1', '0xhalf'))).toMatchObject({ amount: '-0.193', whole: false, alone: null });
});

// Catches: the second price level left out of the effect of one order. The existing split fill only reduces.
it('tells a turn across two price levels in either listing order', () => {
  const first = fill('turn', 1, 2, { positionBefore: '1', amount: '1', price: '60', realisedPnl: '0', venueFee: '0.03', builderFee: '0' });
  const next = fill('turn', 2, 2, { positionBefore: '0', amount: '1', price: '59', venueFee: '0.03', builderFee: '0' });
  for (const rows of [
    [first, next],
    [next, first],
  ]) {
    expect(recordsOf(rows, [], () => null)).toMatchObject([{ did: 'turned', size: '2', price: '59.5' }]);
    // The fee line is the whole order. “This close alone” belongs to the first trade.
    const record = recordsOf(rows, [], () => '-0.05');
    expect(record[0]!.fee.amount).toBe('0.06');
    expect(madeBy(record, accepted('2', 'turn'))).toMatchObject({ amount: '-0.05', alone: '-0.03' });
  }
});

// Catches: the opening share of a single fill counted against the old trade as well as the new one.
it('assigns a reversal fee once even when the two sides have different sizes', () => {
  const turn = fill('turn', 1, 2, {
    positionBefore: '2',
    amount: '3',
    price: '61',
    realisedPnl: '2',
    venueFee: '0.06',
    builderFee: '0.03',
  });
  const record = recordsOf([turn], [], () => '1.874');
  expect(record[0]!.fee.amount).toBe('0.09');
  expect(madeBy(record, accepted('3', 'turn'))).toMatchObject({ amount: '1.874', alone: '1.94' });
});

// Catches: using the same result twice when two trades end in one millisecond. Both have the same market and time.
it('matches each order to the fill that ended its own trade', () => {
  const turn = fill('turn', 1, 2, { positionBefore: '2', amount: '3', price: '61', realisedPnl: '2', venueFee: '0.09', builderFee: '0' });
  const exit = fill('exit', 1, 2, {
    side: 'buy',
    positionBefore: '-1',
    amount: '1',
    price: '62',
    realisedPnl: '-1',
    venueFee: '0.04',
    builderFee: '0',
  });
  const rows = [fills[0]!, turn, exit];
  const ended = tradesOf(rows, []);
  const records = recordsOf(
    rows,
    [],
    (market, when, id) => ended.find((t) => t.market === market && t.closedAt === when && t.closingFillId === id)?.result ?? null,
  );
  expect(records.find((one) => one.id === 'turn')?.whole).toBe('1.874');
  expect(records.find((one) => one.id === 'exit')?.whole).toBe('-1.07');
});

it('says no figure while the exchange or the trade is not read to its end', () => {
  // Only the first of the two parts is in the list yet.
  expect(madeBy(recordsOf(fills.slice(0, 2), [], wholeOf), accepted('1', '0xhalf'))).toMatchObject({
    amount: null,
    record: null,
    reads: true,
  });
  // The last order is there and the trade isn't: its part is never shown as the whole.
  expect(
    madeBy(
      recordsOf(fills, [], () => undefined),
      accepted('1', '0xlast'),
    ),
  ).toMatchObject({ amount: null, whole: false });
  // Nobody can say what the trade made: then the part is told as a part.
  expect(
    madeBy(
      recordsOf(fills, [], () => null),
      accepted('1', '0xlast'),
    ),
  ).toMatchObject({ amount: '-0.083', whole: false, alone: null });
  expect(madeBy(null, accepted('1', '0xlast'))).toMatchObject({ amount: null });
});

// Catches: one press as many things that happened, and an order of two days told as one.
it('puts the parts of one order on one day together, the oldest first', () => {
  const later = { ...fills[2]!, fillId: 'later', filledAt: new Date(Date.UTC(2026, 11, 27, 10)).toISOString() };
  expect(byOrder([later, ...[...fills].reverse()]).map((parts) => parts.map((one) => one.fillId))).toEqual([
    ['later'],
    ['0xlast:1'],
    ['0xhalf:1', '0xhalf:2'],
    ['0xOpen:1'],
  ]);
  const own = { ...fills[0]!, venueClientOrderId: null };
  expect(byOrder([own, { ...own, fillId: 'other' }])).toHaveLength(2);
});

it('tells what arrived for a coin, with its fee paid', () => {
  const coin = { symbol: 'XRP-USDC', price: '0.78569', amount: '32' } as const;
  const sold = fill('0xsold', 1, 11, { ...coin, venueFee: '0.0100568', builderFee: '0.0088', feeAsset: 'USDC' });
  const bought = fill('0xbought', 1, 12, { ...coin, side: 'buy', venueFee: '0.0128', builderFee: '0', feeAsset: 'XRP' });
  expect(recordsOf([sold, bought], [], () => null)).toMatchObject([
    { id: '0xbought', did: 'bought', arrives: { amount: '31.9872', asset: 'XRP' }, fee: { amount: '0.0128', asset: 'XRP' }, brings: null },
    { id: '0xsold', did: 'sold', arrives: { amount: '25.1232232', asset: 'USDC' }, brings: null },
  ]);
});

// Catches: fees paid in two coins added up and named by the first; both are plain amounts, so nothing else sees it.
it('adds up no fees that were paid in two coins', () => {
  const part = (n: number, feeAsset: string) =>
    fill('0xtwo', n, 13, { symbol: 'XRP-USDC', side: 'buy', price: '0.8', amount: '10', venueFee: '0.004', builderFee: '0', feeAsset });
  expect(recordsOf([part(1, 'XRP'), part(2, 'XRP')], [], () => null)).toMatchObject([{ fee: { amount: '0.008', asset: 'XRP' } }]);
  expect(recordsOf([part(1, 'XRP'), part(2, 'USDC')], [], () => null)).toEqual([]);
});

// Catches: an order that rests with a part of it filled and reads as done, and one that was turned down and is nowhere to be found.
it('says what was asked for, how much of it filled, and what became of the rest', () => {
  const order = (id: string, one: Partial<Order>): Order => ({
    id,
    market: 'SOL-PERP',
    side: 'sell',
    kind: 'limit',
    size: '1',
    filled: '0',
    price: '59.8',
    trigger: null,
    closesOnly: true,
    at: Date.parse(at(4)),
    ...one,
  });
  // Catches: an unverified reduction listed as a trade or as zero while the fills are missing.
  const reduced = order('reduced', { filled: { remaining: '0.7' } });
  expect(recordsOf([], [openOf(reduced)], wholeOf)).toEqual([]);
  const cut = order('0xhalf', { size: '2', filled: { remaining: '0.7' } });
  expect(recordsOf(fills.slice(1, 3), [openOf(cut)], wholeOf)).toMatchObject([{ size: '1', remaining: '0.7' }]);
  // Catches: "You asked for 1.4" about an order for 5 that the exchange cut to what was open, and a rest of 4 that never waited.
  const sent = order('0xhalf', { size: '1.4', sent: '5', filled: '1' });
  expect(recordsOf(fills.slice(1, 3), [openOf(sent)], wholeOf)).toMatchObject([{ size: '1', cutTo: '1.4', asked: { size: '5' } }]);
  const half = order('0xhalf', { size: '1.5', filled: '1' });
  const [rests] = recordsOf(fills.slice(0, 3), [openOf(half)], wholeOf);
  expect(rests).toMatchObject({ state: 'waits', size: '1', asked: { size: '1.5', price: '59.8', at: Date.parse(at(4)) } });
  expect(rests).not.toHaveProperty('cutTo');
  const over: Past = { order: half, ended: 'cancelled', words: 'position_closed', at: half.at };
  expect(recordsOf(fills.slice(0, 3), [openOf(half), endOf(over)], wholeOf)[0]).toMatchObject({
    state: 'cancelled',
    why: 'its trade was closed',
  });

  const refused = endOf({ order: order('0xno', { size: '3' }), ended: 'refused', words: '', at: half.at });
  expect(recordsOf([], [refused], wholeOf)).toMatchObject([
    { id: '0xno', state: 'refused', did: null, size: '0', price: null, brings: null, fills: [] },
  ]);
  // The exchange calls it filled and its fills aren't in the list yet: nothing is said, and never that nothing filled.
  expect(recordsOf([], [endOf({ ...over, ended: 'filled' })], wholeOf)).toEqual([]);
});

// Catches: closing perp orders subtracting a non-dollar fee (such as HYPE) directly from USD realised PnL into OrderRecord.brings.
it('sets brings to null on closing perp orders with a non-zero non-dollar fee, while allowing dollar and zero fees', () => {
  const hypeClose = fill('0xhype', 1, 14, {
    price: '61',
    amount: '1',
    positionBefore: '1',
    venueFee: '0.05',
    builderFee: '0',
    feeAsset: 'HYPE',
    realisedPnl: '1',
  });
  const hypeRebate = fill('0xrebate', 1, 15, {
    price: '61',
    amount: '1',
    positionBefore: '1',
    venueFee: '-0.02',
    builderFee: '0',
    feeAsset: 'HYPE',
    realisedPnl: '1',
  });
  const hypeTurn = fill('0xhypeturn', 1, 16, {
    price: '61',
    amount: '3',
    positionBefore: '2',
    venueFee: '0.09',
    builderFee: '0',
    feeAsset: 'HYPE',
    realisedPnl: '2',
  });
  const hypeCancel = [
    fill('0xhypecancel', 1, 17, {
      price: '61',
      amount: '0.5',
      positionBefore: '1',
      venueFee: '0.05',
      builderFee: '0',
      feeAsset: 'HYPE',
      realisedPnl: '0.5',
    }),
    fill('0xhypecancel', 2, 18, {
      price: '61',
      amount: '0.5',
      positionBefore: '0.5',
      venueFee: '-0.05',
      builderFee: '0',
      feeAsset: 'HYPE',
      realisedPnl: '0.5',
    }),
  ];
  const hypeZero = fill('0xhypezero', 1, 19, {
    price: '61',
    amount: '1',
    positionBefore: '1',
    venueFee: '0',
    builderFee: '0',
    feeAsset: 'HYPE',
    realisedPnl: '1',
  });
  const usdcPerp = fill('0xusdcperp', 1, 20, {
    price: '61',
    amount: '1',
    positionBefore: '1',
    venueFee: '0.05',
    builderFee: '0.01',
    feeAsset: 'USDC-PERP',
    realisedPnl: '1',
  });
  const byId = new Map(
    recordsOf([hypeClose, hypeRebate, hypeTurn, ...hypeCancel, hypeZero, usdcPerp], [], () => null).map((one) => [one.id, one]),
  );
  expect(byId.get('0xhype')).toMatchObject({ did: 'closed', brings: null, fee: { amount: '0.05', asset: 'HYPE' } });
  expect(byId.get('0xrebate')).toMatchObject({ did: 'closed', brings: null, fee: { amount: '-0.02', asset: 'HYPE' } });
  expect(byId.get('0xhypeturn')).toMatchObject({ did: 'turned', brings: null, fee: { amount: '0.09', asset: 'HYPE' } });
  expect(byId.get('0xhypecancel')).toMatchObject({ did: 'closed', brings: null, fee: { amount: '0', asset: 'HYPE' } });
  expect(byId.get('0xhypezero')).toMatchObject({ did: 'closed', brings: '1', fee: { amount: '0', asset: 'HYPE' } });
  expect(byId.get('0xusdcperp')).toMatchObject({ did: 'closed', brings: '0.94', fee: { amount: '0.06', asset: 'USDC' } });
});
