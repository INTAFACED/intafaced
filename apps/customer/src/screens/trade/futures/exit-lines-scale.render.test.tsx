// @vitest-environment happy-dom
// The perp desk chart's price scale takes in the position's entry, stop and target, never its liquidation price: a
// liquidation far from the market would stretch the scale and squash the candles to a thin line. Every figure is TEST.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import type { ChartOrderHost } from '../../charts/chart-host';
import { ChartLookContext, DEFAULT_CHART_LOOK } from '../../charts/chart-look';
import { DeskViewProvider } from './desk-view';
import { ExitLines } from './ExitLines';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../../features/protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/venue-wallet/connect-wallet')>()),
  useConnectWallet: () => async () => ({ ok: true }),
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useVenueApi: () => new Proxy({}, { get: () => async () => ({ ok: false, reason: 'unreachable' }) }),
}));
vi.mock('./VenueProtect', async (original) => ({
  ...(await original<typeof import('./VenueProtect')>()),
  useSignPrepared: () => vi.fn(),
  useExitSigner: () => vi.fn(),
}));

// A fake holds only the members ExitLines reads; each field it writes is checked against the real type.
const fake = <T,>(part: Partial<T>): T => part as T;
type Chart = ChartOrderHost['chart'];
type Pane = ReturnType<Chart['panes']>[number];

// TEST chart: price p is drawn at y = 4000 - p, in one 2000-pixel price pane; every option the lines set is kept.
function fakeHost(applied: Record<string, unknown>[]): ChartOrderHost {
  const stage = document.createElement('div');
  const element = document.createElement('div');
  stage.append(element);
  document.body.append(stage);
  const timeScale = fake<ReturnType<Chart['timeScale']>>({
    subscribeVisibleLogicalRangeChange: () => undefined,
    unsubscribeVisibleLogicalRangeChange: () => undefined,
  });
  const chart = fake<Chart>({
    timeScale: () => timeScale,
    subscribeCrosshairMove: () => undefined,
    unsubscribeCrosshairMove: () => undefined,
    panes: () => [fake<Pane>({ paneIndex: () => 0, getHeight: () => 2000 })],
  });
  const main = fake<ChartOrderHost['main']>({
    priceToCoordinate: (price: number) => 4000 - price,
    coordinateToPrice: (y: number) => 4000 - y,
    getPane: () => ({ paneIndex: () => 0, getHeight: () => 2000, getSeries: () => [] }),
    priceScale: () => ({ width: () => 60 }),
    applyOptions: (options: Record<string, unknown>) => void applied.push(options),
  });
  return { chart, main, element, tickSize: '0.1' };
}

const market = { symbol: 'BTC-PERP', quoteAsset: 'USDC', tickSize: '0.1' } as VenueMarket;
let position: VenuePosition;
beforeAll(async () => {
  // The venue's own answer: J-derivatives-03's account after its fifth action holds a long. That recorded long, moved
  // onto BTC-PERP as a small 20x cross long whose estimated liquidation sits far below the market.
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
// The bars' own range on the TEST chart, as the library reads it before the lines take anything in.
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

/** The price scale's range once the lines are drawn: the bars' range through the last provider set, or the bars' alone. */
function scaleWith(openOrders: VenueOrder[], openPositions = true) {
  const applied: Record<string, unknown>[] = [];
  act(() =>
    root.render(
      <ChartLookContext.Provider value={{ ...DEFAULT_CHART_LOOK, openPositions }}>
        <DeskViewProvider value={{ hideBalances: false }}>
          <ExitLines
            host={fakeHost(applied)}
            market={market}
            owner="0x1111111111111111111111111111111111111111"
            position={position}
            openOrders={openOrders}
            basis={basis}
            movesInPlace
            breakeven={vi.fn()}
            breakevenBusy={false}
            breakevenNote={null}
            onChanged={vi.fn()}
          />
        </DeskViewProvider>
      </ChartLookContext.Provider>,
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

  it('takes in a resting order outside the bars, so its line stays on the chart once the liquidation price is left out', () => {
    expect(scaleWith([resting('buy', '49000'), resting('sell', '58000', 'partially_filled')])).toEqual({
      minValue: 49000,
      maxValue: 58000,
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
