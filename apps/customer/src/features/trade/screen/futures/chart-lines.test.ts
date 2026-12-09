// The perp desk chart's lines from the venue account under the chart look: open orders by kind, the position's
// lines while open positions show, and the open P&L as an amount or a percent of the entry value.
import { describe, expect, it } from 'vitest';
import type { ProtectionView } from '@intafaced/contracts/trade-venue-door';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { DEFAULT_CHART_LOOK, type ChartLook } from '../../../charts';
import { engineProtectionLines, openOrderLines } from './chart-lines';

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
