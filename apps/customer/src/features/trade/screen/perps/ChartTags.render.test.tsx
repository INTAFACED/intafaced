// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTagRail, type ChartApi, type ChartHost, type ChartSeries, type TagRail } from '../../../charts';
import type { ChartOrderLine } from '../chart/PriceChart';
import { ChartTags } from './ChartTags';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = <T,>(part: Partial<T>): T => part as T;
interface Painted {
  paneViews(): Array<{ zOrder(): string; renderer(): { draw(target: unknown): void } }>;
  attached(param: { requestUpdate: () => void }): void;
}
type Move = Parameters<ChartApi['subscribeCrosshairMove']>[0];

const HEIGHT = 400;
const PLOT = 575;
let root: Root;
let stage: HTMLDivElement;
let mount: HTMLDivElement;
let host: ChartHost;
let rail: TagRail;
let painted: Painted[];
let redraws: number;
let top: number;
let moves: Move[];

beforeEach(() => {
  painted = [];
  moves = [];
  redraws = 0;
  top = 60_000;
  stage = document.createElement('div');
  const element = document.createElement('div');
  stage.append(element);
  mount = document.createElement('div');
  document.body.append(stage, mount);
  const scale = fake<ReturnType<ChartApi['timeScale']>>({
    options: () => ({ barSpacing: 8, rightOffsetPixels: 75 }),
    scrollPosition: () => 75 / 8,
    scrollToPosition: () => undefined,
    getVisibleLogicalRange: () => ({ from: 0, to: 60 }),
    applyOptions: () => undefined,
    timeToCoordinate: () => 200,
    width: () => PLOT,
  });
  const main: ChartSeries = fake<ChartSeries>({
    attachPrimitive: (primitive) => {
      const one = primitive as Painted;
      painted.push(one);
      one.attached({ requestUpdate: () => void (redraws += 1) });
    },
    detachPrimitive: () => undefined,
    applyOptions: () => undefined,
    priceToCoordinate: (price) => (top - price) / 10,
    coordinateToPrice: (y) => top - y * 10,
    priceFormatter: () => ({ format: (price) => price.toLocaleString('en-US'), formatTickmarks: (prices) => prices.map(String) }),
    priceScale: () => ({ width: () => 80, applyOptions: () => undefined }),
    lastValueData: () => ({ noData: false, price: 58_000, color: '#28ed39' }),
    dataByIndex: () => null,
    priceLines: () => [],
    getPane: () => ({ paneIndex: () => 0, getHeight: () => HEIGHT, getSeries: () => [main] }),
  });
  const pane = fake<ReturnType<ChartApi['panes']>[number]>({ paneIndex: () => 0, getHeight: () => HEIGHT });
  const chart = fake<ChartApi>({
    timeScale: () => scale,
    panes: () => [pane],
    options: () => ({}),
    subscribeCrosshairMove: (move) => void moves.push(move),
    unsubscribeCrosshairMove: () => undefined,
  });
  host = fake<ChartHost>({ element, main, chart, tickSize: '1', symbol: 'BTC-PERP' });
  rail = createTagRail();
  root = createRoot(mount);
});
afterEach(() => {
  act(() => root.unmount());
  stage.remove();
  mount.remove();
});

const LINES: ChartOrderLine[] = [
  { price: '57500', side: 'buy', title: 'Buy 0.05', size: '0.05' },
  { price: '59000', side: 'sell', title: 'Stop', kind: 'stop', size: '0.25' },
  { price: '66000', side: 'sell', title: 'Sell 0.02', size: '0.02' },
];
const draw = (lines: readonly ChartOrderLine[] = LINES) =>
  act(() =>
    root.render(
      <ChartTags
        host={host}
        rail={rail}
        lines={lines}
        lastPrice="58000"
        behind={false}
        clock={{ openMs: Date.now() - 25_000, stepMs: 300_000, offsetMs: 0 }}
        base="BTC"
        quote="USDC"
        tier={4}
        showsRange={false}
      />,
    ),
  );
const paint = () =>
  act(() => {
    for (const one of painted)
      for (const view of one.paneViews()) if (view.zOrder() === 'top') view.renderer().draw({ useBitmapCoordinateSpace: () => undefined });
  });
const tags = () => [...stage.querySelectorAll<HTMLElement>('[data-testid="chart-tag"]')].filter((el) => el.style.display !== 'none');
const words = () => tags().map((el) => el.textContent);
const drawn = () => {
  draw();
  paint();
  paint();
};

describe('the chart’s order and exit tags', () => {
  // Catches: a tag a screen reader can't name, or an order beyond the view said as if it were in it; the painted lines carry no name at all.
  it('each price has one tag, said whole to a screen reader, and one beyond the view says so', () => {
    drawn();
    expect(words().sort()).toEqual(['Buy 0.0557,500', 'Stop59,000', '↑ Sell 0.0266,000']);
    expect(
      tags()
        .map((el) => el.getAttribute('aria-label'))
        .sort(),
    ).toEqual([
      'Buy order, 0.05 BTC: 57,500 USDC',
      'Sell order, 0.02 BTC: 66,000 USDC, above the chart in view',
      'Stop, closes 0.25 BTC: 59,000 USDC',
    ]);
  });

  // Catches: a chart that redraws itself for ever while no price moves. Sixteen charts spent most of each second on that once, and all looked right.
  it('once drawn it asks the chart for nothing more while nothing changes', () => {
    drawn();
    const before = redraws;
    for (let n = 0; n < 5; n += 1) paint();
    expect(redraws).toBe(before);
  });

  // Catches: a tag that stops being a way to move its stop: the handles are given by another part of the chart and any object type-checks.
  it('the stop’s tag hands a press on to what drags the stop', async () => {
    const hands = {
      onPointerDown: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerUp: vi.fn(),
      onPointerCancel: vi.fn(),
      onLostPointerCapture: vi.fn(),
    };
    drawn();
    await act(async () => void rail.holdExits({ grips: { stop: { price: '59000', hands } }, draft: null }));
    paint();
    const stop = tags().find((el) => el.textContent?.startsWith('Stop'))!;
    expect(stop.getAttribute('aria-label')).toBe('Stop, closes 0.25 BTC: 59,000 USDC. Drag to move it.');
    act(() => void stop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(hands.onPointerDown).toHaveBeenCalledTimes(1);
    const buy = tags().find((el) => el.textContent?.startsWith('Buy'))!;
    act(() => void buy.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(hands.onPointerDown).toHaveBeenCalledTimes(1);
  });

  // Catches: tags taken out of the page and put back as the price moves. Each time the browser styles the whole desk anew, so sixteen
  // charts with indicators fell from 40 to 15 pictures a second, and every single picture was right.
  it('a tag that leaves for a while keeps its place in the page, and the arrow keys pass it by', () => {
    const sells = Array.from({ length: 8 }, (_, n): ChartOrderLine => {
      const price = String(69_000 - n * 300);
      return { price, side: 'sell', title: `Sell 0.0${n + 1}`, size: `0.0${n + 1}` };
    });
    const at = (next: number) => {
      top = next;
      paint();
      paint();
    };
    draw(sells);
    at(70_000);
    const before = new Map(tags().map((el) => [el.getAttribute('aria-label'), el]));
    expect(before.size).toBe(8);
    at(60_000);
    expect(tags().length).toBeLessThan(8);
    expect([...before.values()].every((el) => el.isConnected)).toBe(true);
    act(() => tags().at(-1)!.focus());
    act(
      () =>
        void tags()
          .at(-1)!
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })),
    );
    expect(document.activeElement).toBe(tags()[0]);
    at(70_000);
    expect(tags().map((el) => before.get(el.getAttribute('aria-label')) === el)).toEqual(Array(8).fill(true));
  });

  // Catches: tags the keyboard can't reach or leave, or a list left open over the chart after Escape.
  it('the arrow keys walk the tags as one stop, each says its price, and Escape puts that away', () => {
    drawn();
    expect(tags().filter((el) => el.tabIndex === 0)).toHaveLength(1);
    act(() => tags()[0]!.focus());
    const detail = () => stage.querySelector('[data-testid="chart-tag-detail"]');
    expect(detail()?.textContent).toMatch(/USDC$/);
    act(() => void tags()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(detail()).toBeNull();
  });
});

describe('the last price and the pointer’s', () => {
  // Catches: a candle clock that says minutes without seconds, or jumps its width at ten.
  it('the time left to the candle’s close is two digits of minutes and of seconds under the last price', () => {
    drawn();
    const clock = stage.querySelector('[data-testid="candle-countdown"]')!;
    expect(clock.textContent).toMatch(/^04:3\d$/);
    expect(clock.getAttribute('role')).toBe('timer');
    expect(stage.querySelector('[data-testid="chart-last-price"]')?.textContent).toBe('58,000');
  });

  // Catches: the pointer's price printed over the live one when both stand at one height; the two are placed by different hands.
  it('the pointer’s price steps left of the last one near it, and stands in its column elsewhere', () => {
    drawn();
    const quote = stage.querySelector<HTMLElement>('[data-testid="chart-quote-price"]')!;
    const leftAt = (y: number) => {
      act(() => moves.forEach((move) => move({ point: { x: 200, y }, time: 1, sourceEvent: {} } as Parameters<Move>[0])));
      return Number(/translate\((-?[\d.]+)px/.exec(quote.style.transform)![1]);
    };
    const far = leftAt(320);
    expect(quote.textContent).toBe('56,800');
    expect(leftAt(205)).toBeLessThan(far - 74);
    act(() => moves.forEach((move) => move({})));
    expect(quote.style.display).toBe('none');
  });
});
