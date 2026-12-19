// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { ChartLookContext, DEFAULT_CHART_LOOK } from '../../../charts';
import { DeskViewProvider } from './desk-view';
import { ExitLines } from './ExitLines';
import { fakeHost } from './exit-lines-host.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const market = { symbol: 'BTC-PERP', quoteAsset: 'USDC', tickSize: '0.1' } as VenueMarket;
let position: VenuePosition;
beforeAll(async () => {
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const long = venue.positions.find((p) => p.side === 'long');
  if (!long) throw new Error('the recording holds no long after its fifth action');
  position = {
    ...long,
    symbol: 'BTC-PERP',
    size: '0.0007',
    entryPrice: '52648',
    markPrice: '52700',
    leverageBps: 200_000,
    marginMode: 'cross',
    liquidationPrice: { known: true, value: '17174.9' },
  };
});
const exit = (role: 'stop_loss' | 'take_profit', price: string) =>
  ({
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'stop_market',
    reduceOnly: true,
    status: 'open',
    venueClientOrderId: `0x${role}`,
    trigger: { price, role, state: 'waiting' },
  }) as VenueOrder;
const resting = (side: 'buy' | 'sell', price: string, status = 'open', symbol = 'BTC-PERP') =>
  ({ symbol, side, type: 'limit', reduceOnly: false, status, price, venueClientOrderId: `0x${side}${price}` }) as VenueOrder;
const basis = { ok: true, openingFees: 0n, closeFeeBps: 0n } as const;
const bars = () => ({ priceRange: { minValue: 51500, maxValue: 57000 } });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

function scaleWith(openOrders: VenueOrder[], openPositions = true) {
  const applied: Record<string, unknown>[] = [];
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: {} }}>
        <TestVenueProvider wallet={{}} api={new Proxy({}, { get: () => async () => ({ ok: false, reason: 'unreachable' }) })}>
          <ChartLookContext.Provider value={{ ...DEFAULT_CHART_LOOK, openPositions }}>
            <DeskViewProvider value={{ hideBalances: false }}>
              <ExitLines
                host={fakeHost(applied)}
                market={market}
                owner="0x1111111111111111111111111111111111111111"
                position={position}
                openOrders={openOrders}
                basis={basis}
                breakeven={vi.fn()}
                breakevenBusy={false}
                breakevenNote={null}
                onChanged={vi.fn()}
              />
            </DeskViewProvider>
          </ChartLookContext.Provider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  const provider = applied.findLast((options) => 'autoscaleInfoProvider' in options)?.autoscaleInfoProvider as
    ((original: typeof bars) => ReturnType<typeof bars>) | undefined;
  return (provider ? provider(bars) : bars()).priceRange;
}

describe('the perp desk chart’s price scale with a far liquidation price', () => {
  it('takes in the entry and keeps the bars’ range: the liquidation price at 17,174.9 is left out', () => {
    expect(scaleWith([])).toEqual({ minValue: 51500, maxValue: 57000 });
  });

  it('takes in a stop and a target outside the bars while the candles keep 60% of the height, the nearest first; never the liquidation price', () => {
    expect(scaleWith([exit('stop_loss', '51000'), exit('take_profit', '58000')])).toEqual({ minValue: 51000, maxValue: 58000 });
    expect(scaleWith([exit('stop_loss', '50000'), exit('take_profit', '60000')])).toEqual({ minValue: 50000, maxValue: 57000 });
  });

  // Catches: an entry far from today's candles squeezing them to a strip, or dropped from the chart while there is room for it: no type ties the share to the page's rule.
  it('takes in the entry before any exit, until the candles would fall under half the height', () => {
    const entered = (entryPrice: string) => {
      const held = position;
      position = { ...held, entryPrice };
      try {
        return scaleWith([exit('stop_loss', '51400')]);
      } finally {
        position = held;
      }
    };
    expect(entered('48000')).toEqual({ minValue: 48000, maxValue: 57000 });
    expect(entered('46000')).toEqual({ minValue: 51400, maxValue: 57000 });
  });

  it('leaves out a resting order far from the bars, so Auto-scale fits the candles (issue 14401)', () => {
    expect(scaleWith([resting('buy', '40000'), resting('sell', '68000', 'partially_filled')])).toEqual({
      minValue: 51500,
      maxValue: 57000,
    });
  });

  it('leaves out an order no longer live, and one on another market', () => {
    expect(scaleWith([resting('buy', '40000', 'cancelled'), resting('sell', '70000', 'open', 'ETH-PERP')])).toEqual({
      minValue: 51500,
      maxValue: 57000,
    });
  });

  it('with Show open positions off, the bars’ range alone', () => {
    expect(scaleWith([], false)).toEqual({ minValue: 51500, maxValue: 57000 });
  });
});
