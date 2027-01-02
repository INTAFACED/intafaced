import { expect, it } from 'vitest';
import { dec, str, sumOf } from '../../data/decimal';
import { waitingOrder } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import { createApiClient } from '../../shared/api';
import { venueApi, type VenueFill, type VenuePosition } from '../../features/trade/venue-api';
import { fillsOf, orderOf, tradeEventOf } from './account';
import { dealOf } from './deal/tell';
import { activityOf, daysOf, resultsBaseOf, rowsOf } from './money/activity';
import { none, price } from './money/month.testkit';
import { movedOf } from './money/moved';
import { recordsOf } from './orders/record';
import { soFar } from './orders/so-far';
import { walked } from './trades-of';

// TEST figures. Each pair starts flat. The last fill has no client id when the venue closed it.
const start = Date.parse('2026-12-20T10:00:00Z');
const at = (minute: number) => new Date(start + minute * 60_000).toISOString();
function pair(
  minute: number,
  exit: string,
  gross: string,
  venueFee: string,
  adjustment?: string,
  origin: VenueFill['origin'] = 'liquidation',
) {
  const entry: VenueFill = {
    symbol: 'ETH-PERP',
    amount: '0.1',
    side: 'buy',
    price: '3000.1',
    positionBefore: '0',
    realisedPnl: null,
    venueFee: '0.135004',
    builderFee: '0.015',
    role: 'taker',
    feeAsset: 'USDC',
    filledAt: at(minute),
    fillId: at(minute),
    venueClientOrderId: at(minute),
    origin: 'user',
  };
  const close = {
    ...entry,
    side: 'sell',
    price: exit,
    positionBefore: entry.amount,
    realisedPnl: gross,
    venueFee,
    builderFee: origin === 'take_profit' ? '0.015299' : '0',
    filledAt: at(minute + 1),
    fillId: at(minute + 1),
    venueClientOrderId: origin === 'liquidation' ? null : at(minute + 1),
    origin,
    ...(adjustment === undefined ? {} : { settlementAdjustment: adjustment }),
  } as const;
  return [entry, close] as const;
}
const cases = [
  { fills: pair(1, '3059.9', '5.98', '0.137695', undefined, 'take_profit'), net: '5.677002', brings: '5.827006', end: 'target' },
  { fills: pair(3, '2200', '-80.01', '0', '20.150004'), net: '-60.01', brings: '-59.859996', end: 'liquidation' },
  { fills: pair(5, '2449.9', '-55.02', '0.110245'), net: '-55.280249', brings: '-55.130245', end: 'liquidation' },
  { fills: pair(7, '2430', '-57.01', '0', '-2.849996'), net: '-60.01', brings: '-59.859996', end: 'liquidation' },
];

// Catches a venue close counted at the price move alone, counted twice, or still shown as a pending close.
it.each(cases)('keeps the price and costs separate for $end settling at $net', ({ fills, net, brings, end }) => {
  const [, close] = fills;
  const { ended } = walked(fills, []);
  const endedTrade = ended[0]!;
  expect(endedTrade.trade).toMatchObject({ result: net, ended: end, closingFillId: close.fillId });
  const shown = fillsOf(fills)[0]!;
  expect(shown.profit).toBe(close.realisedPnl);
  expect(shown.settlementAdjustment).toBe(close.settlementAdjustment);
  expect(tradeEventOf([close]).effect).toBe(brings);
  expect(recordsOf(fills, [], () => endedTrade.trade.result)[0]).toMatchObject({ brings, whole: net });
  const order = orderOf(
    waitingOrder({
      symbol: close.symbol,
      side: close.side,
      price: close.price,
      amount: close.amount,
      filled: close.amount,
      remaining: '0',
      status: 'filled',
      reduceOnly: true,
      origin: close.origin,
      venueClientOrderId: close.venueClientOrderId,
    }),
    endedTrade.trade.closedAt,
  );
  const deal = dealOf(
    {
      market: close.symbol,
      now: endedTrade.trade.closedAt,
      position: null,
      runs: [{ it: endedTrade, end: endedTrade.trade.closedAt }],
      signed: [],
      listed: [{ order, state: 'filled' }],
      holds: [],
      told: [],
    },
    close.fillId,
  )!;
  expect(deal).toMatchObject({ made: close.realisedPnl, fees: str(endedTrade.fees), net, funding: '0' });
  expect(deal.settlementAdjustment).toBe(close.settlementAdjustment);
  expect(deal.steps).toHaveLength(2);
  expect(deal.steps[1]).toMatchObject({ by: end, state: 'done', did: 'closed', brings });
  if (end === 'liquidation') expect(shown).toMatchObject({ liquidation: true, brings });
});

it('reconciles the day, both markets and every trade from the venue API in reverse order', async () => {
  const [buy, sell] = pair(9, '57999', '-10.01', '0.130497', undefined, 'stop');
  const btc = { symbol: 'BTC-PERP', amount: '0.005' };
  const wire = [
    ...cases.flatMap((one) => one.fills),
    { ...buy, ...btc, price: '60001', venueFee: '0.135002' },
    { ...sell, ...btc, positionBefore: btc.amount, builderFee: '0.014499' },
  ].reverse();
  const api = createApiClient({
    fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'https://example.test');
      if (url.pathname.endsWith('/venue/status')) return Response.json({ enabled: false });
      expect(url.pathname).toBe('/api/v1/venue/fills');
      expect(url.searchParams.get('origins')).toBe('true');
      return Response.json({ venueId: 'sim', asOf: at(11), value: wire });
    },
  });
  const read = await venueApi(api).fills('test', at(0), undefined, { origins: 'true' });
  if (!read.ok) throw new Error(read.message);
  const fills = read.data.value;
  expect(fills).toStrictEqual(wire);
  const trades = walked(fills, []).ended.map((one) => one.trade);
  expect(trades).toHaveLength(5);
  expect(trades[0]).toMatchObject({ ended: 'stop', result: '-10.304998' });
  expect(str(sumOf(trades.map((one) => dec(one.result)!)))).toBe('-179.928245');
  const rows = rowsOf(movedOf({ ...none, fills }), price, trades);
  const now = Date.parse(at(11));
  const all = activityOf(rows, { what: 'trades' }, 100, [], now);
  expect(all.sums).toMatchObject({ lines: 10, fees: '-1.158253', closed: '-178.769992', net: '-179.928245' });
  expect(daysOf(rows, trades, start, now)[0]).toMatchObject({
    booked: '-179.928245',
    cents: '-179.93',
    markets: expect.arrayContaining([
      { market: 'ETH-PERP', booked: '-169.623247', made: '-169.623247' },
      { market: 'BTC-PERP', booked: '-10.304998', made: '-10.304998' },
    ]),
  });
  expect(str(resultsBaseOf(start, rows, trades).closed)).toBe('-178.769992');
});

it('does not identify an old fill by its price or supply an adjustment', () => {
  const [entry, close] = pair(1, '2200', '-80.01', '0');
  const legacy = [entry, { ...close, origin: undefined }];
  expect(walked(legacy, []).ended[0]?.trade).toMatchObject({ ended: 'unknown', result: '-80.160004' });
  expect(fillsOf(legacy)[0]).not.toHaveProperty('settlementAdjustment');
});

it('keeps pending, partial and unrelated orders when matching a venue close', () => {
  const fills = pair(1, '2200', '-80.01', '0', '20.150004');
  const endedTrade = walked(fills, []).ended[0]!;
  const at = endedTrade.trade.closedAt;
  const listed = orderOf(
    waitingOrder({
      symbol: endedTrade.trade.market,
      side: 'sell',
      amount: '0.1',
      filled: '0.1',
      remaining: '0',
      origin: 'liquidation',
      venueClientOrderId: null,
      reduceOnly: true,
    }),
    at,
  );
  const deal = dealOf(
    {
      market: endedTrade.trade.market,
      now: at,
      position: null,
      runs: [{ it: endedTrade, end: at }],
      signed: [],
      holds: [],
      told: [],
      listed: [
        { order: listed, state: 'filled' },
        { order: { ...listed, id: 'pending', filled: '0' }, state: 'waits' },
        { order: { ...listed, id: 'partial', filled: '0.05' }, state: 'filled' },
        { order: { ...listed, id: 'other', liquidation: 'client' }, state: 'filled' },
        { order: { ...listed, id: 'earlier', at: at - 1 }, state: 'filled' },
      ],
    },
    endedTrade.trade.id,
  )!;
  expect(deal.steps.filter((s) => s.what === 'order' && !s.did).map((s) => s.id)).toEqual(['earlier', 'pending', 'partial', 'other']);
});

it('includes a settled reduction and funding once in the open risk readout and on the final close', () => {
  const [entry, close] = pair(1, '2200', '-80.01', '0', '20.150004');
  const fills = [
    { ...entry, amount: '0.2' },
    { ...close, positionBefore: '0.2' },
  ];
  const payment = {
    paymentId: 'p',
    side: 'long' as const,
    markPrice: null,
    symbol: entry.symbol,
    periodAt: at(3),
    amount: '-0.04',
    asset: 'USDC',
    rate: '0.01',
    size: '0.1',
  };
  const position = { symbol: entry.symbol, side: 'long', size: '0.1', entryPrice: entry.price } as VenuePosition;
  expect(soFar(position, fills, [payment])?.net).toBe('-60.05');
  const last = { ...close, fillId: 'last', filledAt: at(4), realisedPnl: '-80.01', settlementAdjustment: '20.150004' };
  const { ended } = walked([...fills, last], [payment]);
  expect(ended[0]?.trade.result).toBe('-119.909996');
});
