// @vitest-environment happy-dom
// Privacy mode leaves the stop, target and entry lines off the perp desk's chart: a line on a priced axis is its price.
// With it off, the lines show the venue's figures. Every figure is TEST.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import type { ChartOrderHost } from '../../charts/chart-host';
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

// TEST chart: price p is drawn at y = 4000 - p, in one 2000-pixel price pane.
function fakeHost(paneHeight = 2000): ChartOrderHost {
  const stage = document.createElement('div');
  const element = document.createElement('div');
  Object.defineProperty(element, 'clientWidth', { value: 380 });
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
    panes: () => [fake<Pane>({ paneIndex: () => 0, getHeight: () => paneHeight })],
  });
  const main = fake<ChartOrderHost['main']>({
    priceToCoordinate: (price: number) => 4000 - price,
    coordinateToPrice: (y: number) => 4000 - y,
    getPane: () => ({ paneIndex: () => 0, getHeight: () => paneHeight, getSeries: () => [] }),
    priceScale: () => ({ width: () => 60 }),
    applyOptions: () => undefined,
  });
  return { chart, main, element, tickSize: '0.1' };
}

const market = { symbol: 'ETH-PERP', quoteAsset: 'USDC', tickSize: '0.1' } as VenueMarket;
const position = {
  symbol: 'ETH-PERP',
  side: 'long',
  size: '0.05',
  entryPrice: '3000',
  markPrice: '3000',
  unrealisedPnl: '0',
  liquidationPrice: { known: false },
} as VenuePosition;
const exit = (role: 'stop_loss' | 'take_profit', price: string) =>
  ({
    symbol: 'ETH-PERP',
    side: 'sell',
    type: 'stop_market',
    reduceOnly: true,
    status: 'open',
    venueClientOrderId: `0x${role}`,
    trigger: { price, role, state: 'waiting' },
  }) as VenueOrder;
// No closing fee in the basis keeps the arithmetic plain: 0.05 × (2850 − 3000) = −7.5, 0.05 × (3200 − 3000) = +10.
const basis = { ok: true, openingFees: 0n, closeFeeBps: 0n } as const;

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

function draw(hideBalances: boolean, [stop, target] = ['2850', '3200'], paneHeight = 2000) {
  act(() =>
    root.render(
      <DeskViewProvider value={{ hideBalances }}>
        <ExitLines
          host={fakeHost(paneHeight)}
          market={market}
          owner="0x1111111111111111111111111111111111111111"
          position={position}
          openOrders={[exit('stop_loss', stop!), exit('take_profit', target!)]}
          basis={basis}
          breakeven={vi.fn()}
          breakevenBusy={false}
          breakevenNote={null}
          onChanged={vi.fn()}
        />
      </DeskViewProvider>,
    ),
  );
}
const line = (kind: 'stop' | 'target') => document.querySelector(`[data-testid="exit-line-${kind}"]`)?.textContent ?? '';

describe('the chart’s stop and target lines under privacy mode', () => {
  it('privacy off: each line carries its profit or loss in the quote asset', () => {
    draw(false);
    expect(line('stop')).toContain('-7.50 USDC');
    expect(line('target')).toContain('+10.00 USDC');
  });

  it('privacy on: no line, price or handle is drawn, for the eye or a screen reader; all return when shown (#12734)', () => {
    draw(true);
    expect(document.querySelector('[data-testid^="exit-line-"]')).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/2,?850|3,?200|3,?000/);
    draw(false);
    expect(line('stop')).toContain('Stop 2,850 · -7.50 USDC');
    expect(line('target')).toContain('Target 3,200 · +10.00 USDC');
  });
});
