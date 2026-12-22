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
const basis = { ok: true, openingFees: 0n, closeFeeBps: 0n, trade: null } as const;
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

function scaleWith(openOrders: VenueOrder[], openPositions = true, held = position) {
  const applied: Record<string, unknown>[] = [];
  const chart = fakeHost(applied);
  Object.defineProperty(chart.element, 'clientWidth', { value: 900 });
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: {} }}>
        <TestVenueProvider wallet={{}} api={new Proxy({}, { get: () => async () => ({ ok: false, reason: 'unreachable' }) })}>
          <ChartLookContext.Provider value={{ ...DEFAULT_CHART_LOOK, openPositions }}>
            <DeskViewProvider value={{ hideBalances: false }}>
              <ExitLines
                host={chart}
                market={market}
                owner="0x1111111111111111111111111111111111111111"
                position={held}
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

  it('takes in a stop and a target outside the bars, so each stays on the chart to drag; never the liquidation price', () => {
    expect(scaleWith([exit('stop_loss', '50000'), exit('take_profit', '60000')])).toEqual({ minValue: 50000, maxValue: 60000 });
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

// Catches: Stop to entry drawn over the chart's Long key when the entry is above or below the prices shown, as it was after a market change; no type or other test sees where a key lands without its line.
it('the Stop to entry key is on the chart while its entry is, and gone while the entry is off the scale', () => {
  const key = () => [...document.querySelectorAll('button')].filter((one) => one.textContent === 'Stop to entry');
  scaleWith([], true, { ...position, entryPrice: '3000' });
  expect(key()).toHaveLength(1);
  scaleWith([], true, { ...position, entryPrice: '52648' });
  expect(key()).toHaveLength(0);
});
