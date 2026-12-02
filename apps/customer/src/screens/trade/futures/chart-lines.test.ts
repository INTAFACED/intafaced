// The perp desk chart's lines from the venue account under the chart look: open orders by kind, the position's
// lines while open positions show, and the open P&L as an amount or a percent of the entry value.
import { describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { DEFAULT_CHART_LOOK, type ChartLook } from '../../charts/chart-look';
import { chartLineOf, openOrderLines } from './chart-lines';
import { positionLines } from './risk-strip';

const t = ((key: string, values?: Record<string, string>) => (values ? `${key}:${JSON.stringify(values)}` : key)) as Parameters<
  typeof openOrderLines
>[4];
const position = (over: Partial<VenuePosition> = {}): VenuePosition =>
  ({
    symbol: 'BTC-PERP',
    side: 'long',
    size: '0.5',
    entryPrice: '96000',
    unrealisedPnl: '500',
    liquidationPrice: { known: false },
    ...over,
  }) as VenuePosition;
const order = (over: Partial<VenueOrder>): VenueOrder =>
  ({
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    price: '95000',
    remaining: '0.2',
    status: 'open',
    reduceOnly: false,
    trigger: null,
    ...over,
  }) as VenueOrder;
const look = (patch: Partial<ChartLook>): ChartLook => ({ ...DEFAULT_CHART_LOOK, ...patch });

const LIMIT = order({});
const STOP_ENTRY = order({
  type: 'market',
  price: '0',
  trigger: { price: '97500', source: 'mark', role: 'stop', state: 'waiting', triggeredAt: null, failure: null },
});
const STOP_LIMIT = order({
  type: 'limit',
  price: '97600',
  trigger: { price: '97550', source: 'mark', role: 'stop', state: 'waiting', triggeredAt: null, failure: null },
});
const EXIT = order({
  side: 'sell',
  type: 'market',
  reduceOnly: true,
  trigger: { price: '94000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
});

describe('the desk chart’s open-order lines', () => {
  it('draws each live trigger order on the market at its trigger, named by kind, side and what is left; a resting order is left to restingLines', () => {
    const lines = openOrderLines(
      'BTC-PERP',
      position(),
      [LIMIT, STOP_ENTRY, STOP_LIMIT, EXIT, order({ symbol: 'ETH-PERP', trigger: STOP_ENTRY.trigger }), order({ status: 'filled' })],
      DEFAULT_CHART_LOOK,
      t,
    );
    expect(lines.map((line) => [line.price, line.side, line.title])).toEqual([
      ['97500', 'buy', 'Line order:{"kind":"Order kind stopMarket","side":"Line buy","size":"0.2"}'],
      ['97550', 'buy', 'Line order:{"kind":"Order kind stopLimit","side":"Line buy","size":"0.2"}'],
    ]);
  });

  it.each([
    ['stopMarket', [STOP_LIMIT.trigger!.price]],
    ['stopLimit', [STOP_ENTRY.trigger!.price]],
  ] as const)('leaves out the %s orders when that kind is off', (kind, prices) => {
    const lines = openOrderLines(
      'BTC-PERP',
      position(),
      [LIMIT, STOP_ENTRY, STOP_LIMIT],
      look({ orderKinds: { ...DEFAULT_CHART_LOOK.orderKinds, [kind]: false } }),
      t,
    );
    expect(lines.map((line) => line.price)).toEqual(prices);
  });

  it('draws none with open orders off', () => {
    expect(openOrderLines('BTC-PERP', position(), [LIMIT, STOP_ENTRY], look({ openOrders: false }), t)).toEqual([]);
  });

  it('without a position, a reduce-only trigger is an order of its own and is drawn', () => {
    expect(openOrderLines('BTC-PERP', undefined, [EXIT], DEFAULT_CHART_LOOK, t).map((line) => line.price)).toEqual(['94000']);
  });
});

describe('the position’s lines', () => {
  it('writes the open P&L as an amount, or as a percent of the entry value', () => {
    const [entry] = positionLines(position(), []);
    expect(chartLineOf(entry!, t, position(), 'amount').title).toBe('Line entry:{"side":"side_long","size":"0.5","result":"+500.00"}');
    expect(chartLineOf(entry!, t, position(), 'percent').title).toBe(
      'Line entry percent:{"side":"side_long","size":"0.5","result":"+1.04"}',
    );
    const losing = position({ unrealisedPnl: '-480' });
    const [down] = positionLines(losing, []);
    expect(chartLineOf(down!, t, losing, 'percent').title).toBe('Line entry percent:{"side":"side_long","size":"0.5","result":"-1.00"}');
  });

  it('a stop or target line carries the order it is drawn from, so its kind can be shown or hidden', () => {
    const lines = positionLines(position(), [EXIT]);
    expect(lines.find((line) => line.kind === 'stop')?.order).toBe(EXIT);
  });
});
