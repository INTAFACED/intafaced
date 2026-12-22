// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import type { ChartOrderHost } from '../../../charts';
import { DeskViewProvider } from './desk-view';
import { ExitLines } from './ExitLines';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = <T,>(part: Partial<T>): T => part as T;
type Chart = ChartOrderHost['chart'];
type Pane = ReturnType<Chart['panes']>[number];

const PHONE_PLOT_PX = 380;
const PLOT_WITH_ROOM_FOR_RESULTS_PX = 700;

function fakeHost(paneHeight: number, plotWidth: number): ChartOrderHost {
  const stage = document.createElement('div');
  const element = document.createElement('div');
  Object.defineProperty(element, 'clientWidth', { value: plotWidth });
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
    attachPrimitive: () => undefined,
    detachPrimitive: () => undefined,
  });
  return { chart, main, element, tickSize: '0.1' };
}

const market = { symbol: 'ETH-PERP', baseAsset: 'ETH', quoteAsset: 'USDC', tickSize: '0.1' } as VenueMarket;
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
    amount: '0.05',
    remaining: '0.05',
    venueClientOrderId: `0x${role}`,
    trigger: { price, role, state: 'waiting' },
  }) as VenueOrder;
const basis = { ok: true, openingFees: 0n, closeFeeBps: 0n, trade: null } as const;

const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void };
const asPhone = () => page.setViewport({ width: 390, height: 844 });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  page.setViewport({ width: 1024, height: 768 });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

function draw(
  hideBalances: boolean,
  [stop, target] = ['2850', '3200'],
  { paneHeight = 2000, plotWidth = PLOT_WITH_ROOM_FOR_RESULTS_PX } = {},
) {
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: {} }}>
        <TestVenueProvider wallet={{}} api={new Proxy({}, { get: () => async () => ({ ok: false, reason: 'unreachable' }) })}>
          <DeskViewProvider value={{ hideBalances }}>
            <ExitLines
              host={fakeHost(paneHeight, plotWidth)}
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
          </DeskViewProvider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
}
const line = (kind: 'stop' | 'target') => document.querySelector(`[data-testid="exit-line-${kind}"]`)?.textContent ?? '';

describe('the chart’s stop and target lines under privacy mode', () => {
  it('privacy off: each line carries its profit or loss in the quote asset', () => {
    draw(false);
    expect(line('stop')).toContain('−7.50 USDC');
    expect(line('target')).toContain('+10.00 USDC');
  });

  // Catches: the chart's stop label going back to the raw fraction, -7.49385 USDC; the other line tests use whole-cent results, so they cannot tell.
  it('a stop whose loss is no whole cent labels it to the cent, never the raw fraction (#14972)', () => {
    draw(false, ['2850.123', '3200']);
    expect(line('stop')).toContain('−7.49 USDC');
    expect(line('stop')).not.toContain('7.49385');
  });

  it('privacy on: no line, price or handle is drawn, for the eye or a screen reader; all return when shown (#12734)', () => {
    draw(true);
    expect(document.querySelector('[data-testid^="exit-line-"]')).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/2,?850|3,?200|3,?000/);
    draw(false);
    expect(line('stop')).toContain('Stop 2,850 · −7.50 USDC');
    expect(line('target')).toContain('Target 3,200 · +10.00 USDC');
  });
});

// Catches: a narrow chart whose stop and target tags carry their results again and lie across the candles; every word is valid copy to types and the other tests use a wide chart.
it('a narrow chart on a computer names its stop and target by price alone', () => {
  draw(false, ['2850', '3200'], { plotWidth: PHONE_PLOT_PX });
  expect(line('stop')).toBe('Stop 2,850');
  expect(line('target')).toBe('Target 3,200');
});

// Catches: a desk label that ends in "R not known" when the risk is not known, or a phone label that changes with it; the words are plain strings, so either type-checks.
it('a stop whose risk is not known says its price and result alone on the desk, and keeps its words on the phone', () => {
  draw(false);
  expect(line('stop')).toBe('Stop 2,850 · −7.50 USDC');
  expect(line('target')).toBe('Target 3,200 · +10.00 USDC');
  asPhone();
  draw(false);
  expect(line('stop')).toBe('Stop 2,850 · -7.50 USDC · R not known');
});

describe('the Breakeven key on a phone’s chart', () => {
  const SIZES: Record<string, [number, number]> = {
    'exit-line-stop': [210, 24],
    'exit-line-target': [210, 24],
    'exit-line-entry': [89, 24],
    'exit-line-entry-actions': [79, 42],
  };
  const sizeOf = (el: HTMLElement) => SIZES[el.dataset.testid ?? ''] ?? [0, 0];
  beforeEach(() => {
    asPhone();
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return sizeOf(this)[0];
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return sizeOf(this)[1];
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const boxOf = (id: string) => {
    const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    const [width, height] = sizeOf(el);
    const top = parseFloat(el.style.insetBlockStart) - (el.dataset.mark === 'menu' ? 0 : height / 2);
    const left = parseFloat(el.style.insetInlineStart);
    return { left, right: left + width, top, bottom: top + height };
  };

  it.each([
    ['past the stop', 2000, { left: 8, top: 1048 }],
    ['beside the stop in a plot that ends under it', 1060, { left: 226, top: 1014 }],
  ])('goes %s, covering neither the stop nor the target', (_, paneHeight, at) => {
    draw(false, ['2965', '3035'], { paneHeight, plotWidth: PHONE_PLOT_PX });
    const key = boxOf('exit-line-entry-actions');
    for (const id of ['exit-line-stop', 'exit-line-target', 'exit-line-entry']) {
      const label = boxOf(id);
      const apart = key.right <= label.left || label.right <= key.left || key.bottom <= label.top || label.bottom <= key.top;
      expect(apart, `${id} ${JSON.stringify({ key, label })}`).toBe(true);
    }
    expect(key).toMatchObject(at);
  });
});
