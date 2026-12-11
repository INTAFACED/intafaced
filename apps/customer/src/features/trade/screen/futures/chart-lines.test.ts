import { describe, expect, it } from 'vitest';
import type { ProtectionView } from '@intafaced/contracts/trade-venue-door';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { DEFAULT_CHART_LOOK, type ChartLook } from '../../../charts';
import { chartLineOf, engineProtectionLines, openOrderLines } from './chart-lines';
import { exitOf } from './exit-figures';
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
  venueClientOrderId: 'exit-1',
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

describe('a held position’s protections', () => {
  const exit = (price: string, role: 'stop_loss' | 'take_profit') =>
    order({ ...EXIT, venueClientOrderId: `exit-${price}`, trigger: { ...EXIT.trigger!, price, role } });
  const trailing = {
    id: 'p1',
    kind: 'trailing_stop',
    role: 'stop_loss',
    restsOn: 'engine',
    symbol: 'BTC-PERP',
    side: 'sell',
    quantity: '0.5',
    triggerPrice: null,
    trailingDistance: '500',
    currentTrigger: '95500',
    status: 'armed',
  } as ProtectionView;
  const ORDERS = [exit('94000', 'stop_loss'), exit('93000', 'stop_loss'), exit('99000', 'take_profit'), exit('101000', 'take_profit')];

  it('two stops, two targets and a trailing stop are each drawn exactly once: the first of each drags, the rest are lines', () => {
    const dragged = [exitOf(position(), ORDERS, 'stop_loss'), exitOf(position(), ORDERS, 'take_profit')].map((o) => o!.trigger!.price);
    const lines = [
      ...openOrderLines('BTC-PERP', position(), ORDERS, DEFAULT_CHART_LOOK, t),
      ...engineProtectionLines('BTC-PERP', [trailing], position(), DEFAULT_CHART_LOOK, t),
    ].map((line) => line.price);
    expect([...dragged, ...lines].sort()).toEqual(['101000', '93000', '94000', '95500', '99000']);
    const further = openOrderLines('BTC-PERP', position(), ORDERS, DEFAULT_CHART_LOOK, t);
    expect(further.map((line) => [line.price, line.tone, line.title?.includes('takeProfit')])).toEqual([
      ['93000', 'down', false],
      ['101000', 'up', true],
    ]);
  });

  it('a protection that rests on the venue, has ended, is on another market or is a kind turned off draws no second line', () => {
    const draws = (over: Partial<ProtectionView>, chart = DEFAULT_CHART_LOOK) =>
      engineProtectionLines('BTC-PERP', [{ ...trailing, ...over }], position(), chart, t).length;
    expect(draws({})).toBe(1);
    expect(draws({ restsOn: 'venue' })).toBe(0);
    expect(draws({ status: 'cancelled' })).toBe(0);
    expect(draws({ symbol: 'ETH-PERP' })).toBe(0);
    expect(draws({ currentTrigger: null })).toBe(0);
    expect(draws({}, look({ orderKinds: { ...DEFAULT_CHART_LOOK.orderKinds, trailingStop: false } }))).toBe(0);
  });

  it('#13399: an engine exit is drawn only beside the position it closes: none with no position, none beside a reversed one', () => {
    const draws = (held: VenuePosition | null) => engineProtectionLines('BTC-PERP', [trailing], held, DEFAULT_CHART_LOOK, t).length;
    expect(draws(position())).toBe(1);
    expect(draws(null)).toBe(0);
    expect(draws(position({ side: 'short' }))).toBe(0);
    expect(draws(position({ symbol: 'ETH-PERP' }))).toBe(0);
    expect(
      engineProtectionLines('BTC-PERP', [{ ...trailing, side: 'buy' }], position({ side: 'short' }), DEFAULT_CHART_LOOK, t),
    ).toHaveLength(1);
  });
});

describe('the position’s lines', () => {
  // Catches: a chart stop or target label printing the raw sum (-193.04160512) instead of cents (#14972); the label is a free string, so no type or lint holds its digits.
  it('#14972: labels a stop or target with its result in cents', () => {
    expect(chartLineOf({ kind: 'stop', price: '46239', result: '-193.04160512' }, t, position()).title).toBe(
      'Line stop:{"result":"-193.04"}',
    );
    expect(chartLineOf({ kind: 'target', price: '99000', result: '1234.5' }, t, position()).title).toBe(
      'Line target:{"result":"+1,234.50"}',
    );
  });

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
});
