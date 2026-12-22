// @vitest-environment happy-dom
import { act } from 'react';
import { SummitMode } from '../summit/summit-context';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChartOrderLine } from '../chart/PriceChart';
import { edgeOf, OffRangeLines, tagPlaces, type OffRangeHost } from './OffRangeLines';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Painted {
  paneViews(): Array<{ renderer(): { draw(): void } }>;
}

const HEIGHT = 300;
const yOf = (price: number) => ((51_500 - price) / 6_500) * HEIGHT;

let box: HTMLDivElement;
let root: Root;
let attached: Painted[];
let host: OffRangeHost;
let drawnLines: number[];
let lastPrice: number | null;
let lineState: Map<number, { lineVisible: boolean; axisLabelVisible: boolean }>;

beforeEach(() => {
  attached = [];
  drawnLines = [];
  lastPrice = null;
  lineState = new Map();
  box = document.createElement('div');
  const stage = document.createElement('div');
  const element = document.createElement('div');
  stage.append(element);
  const mount = document.createElement('div');
  box.append(stage, mount);
  document.body.append(box);
  host = {
    element,
    chart: { panes: () => [{ paneIndex: () => 0, getHeight: () => HEIGHT }] },
    main: {
      attachPrimitive: (p) => void attached.push(p as Painted),
      detachPrimitive: (p) => void attached.splice(attached.indexOf(p as Painted), 1),
      priceScale: () => ({ width: () => 64 }),
      priceToCoordinate: (price) => yOf(price),
      priceLines: () => drawnLines.map((price) => drawnLine(price)),
      getPane: () => ({ paneIndex: () => 0, getHeight: () => HEIGHT, getSeries: () => [] }),
      options: () => ({}),
      lastValueData: () => (lastPrice === null ? { noData: true } : { noData: false, price: lastPrice }),
    },
  } as OffRangeHost;
  root = createRoot(mount);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const ownOptions = new Map<number, { price: number; lineVisible: boolean; axisLabelVisible: boolean }>();
let redrawsAsked = 0;
function drawnLine(price: number) {
  const options = ownOptions.get(price) ?? { price, title: 'Buy 0.05', lineVisible: true, axisLabelVisible: true };
  ownOptions.set(price, options);
  const newHandleAtEachCallAsTheLibraryGives = {
    options: () => options,
    applyOptions: (o: { lineVisible: boolean; axisLabelVisible: boolean }) => {
      redrawsAsked += 1;
      Object.assign(options, o);
      lineState.set(price, { lineVisible: options.lineVisible, axisLabelVisible: options.axisLabelVisible });
    },
  };
  return newHandleAtEachCallAsTheLibraryGives;
}
afterEach(() => {
  ownOptions.clear();
  redrawsAsked = 0;
});

const LIMIT_LONG: ChartOrderLine = { price: '20000', side: 'buy', title: 'Limit buy 0.001' };
const NEAR: ChartOrderLine = { price: '48000', side: 'sell', title: 'Limit sell 0.001' };
const HIGH: ChartOrderLine = { price: '90000', side: 'sell', title: 'Limit sell 0.002' };

const draw = (lines: ChartOrderLine[]) => act(() => root.render(<OffRangeLines tick="0.1" host={host} lines={lines} />));
const paint = () => act(() => attached.forEach((p) => p.paneViews()[0]!.renderer().draw()));
const tags = () => [...box.querySelectorAll<HTMLElement>('[data-testid="chart-off-range-line"]')];
const shown = () => tags().filter((el) => !el.hidden);

describe('a line outside the chart’s view is named at its edge (#14551, #14548)', () => {
  // Catches: a duplicate price hiding breakeven or a missing label after zoom. Only the Summit host hides both axis and line.
  it('Summit draws one price for a level beyond the plot and restores its axis label on re-entry', () => {
    drawnLines = [20_000, 48_000];
    act(() =>
      root.render(
        <SummitMode.Provider value>
          <OffRangeLines tick="0.1" host={host} lines={[LIMIT_LONG, NEAR]} />
        </SummitMode.Provider>,
      ),
    );
    paint();
    expect(shown()).toHaveLength(1);
    expect(lineState.get(20_000)).toEqual({ lineVisible: false, axisLabelVisible: false });
    expect(lineState.has(48_000)).toBe(false);
    host.main.priceToCoordinate = () => 100;
    paint();
    expect(shown()).toHaveLength(0);
    expect(lineState.get(20_000)).toEqual({ lineVisible: true, axisLabelVisible: true });
  });

  // Catches: a chart that redraws itself for ever while no price moves. Sixteen charts spent most of each second on it, and all looked right.
  it('an order beyond the view is hidden once: later draws ask the chart for nothing', () => {
    drawnLines = [20_000];
    act(() =>
      root.render(
        <SummitMode.Provider value>
          <OffRangeLines tick="0.1" host={host} lines={[LIMIT_LONG]} />
        </SummitMode.Provider>,
      ),
    );
    for (let draws = 0; draws < 5; draws += 1) paint();
    expect(redrawsAsked).toBe(1);
  });

  it('a resting limit long far under the candles is named at the bottom edge with its words and price', () => {
    draw([LIMIT_LONG]);
    paint();
    expect(shown()).toHaveLength(1);
    const tag = shown()[0]!;
    expect(tag.dataset.edge).toBe('below');
    expect(tag.dataset.tone).toBe('up');
    expect(tag.textContent).toContain('Limit buy 0.001 · 20,000');
    expect(tag.textContent).toContain('Limit buy 0.001 at 20,000, below the chart in view');
    expect(tag.style.insetInlineEnd).toBe('64px');
  });

  // Catches: an estimated liquidation named with every digit the venue's sum gave (53,027.6354430387); the line itself is a plain string to the types.
  it('a price finer than the market’s tick is named on the tick', () => {
    draw([{ price: '20027.6354430387', side: 'buy', tone: 'neutral', title: 'Liquidation, est.' }]);
    paint();
    expect(shown()[0]!.textContent).toContain('Liquidation, est. · 20,027.6');
    expect(shown()[0]!.textContent).not.toContain('20,027.63');
  });

  it('switched off (no line handed in), nothing is named: the switch changes what is seen', () => {
    draw([LIMIT_LONG]);
    paint();
    expect(shown()).toHaveLength(1);
    draw([]);
    paint();
    expect(shown()).toHaveLength(0);
  });

  it('a line in view has no tag: the chart draws it itself', () => {
    draw([NEAR]);
    paint();
    expect(tags()).toHaveLength(1);
    expect(shown()).toHaveLength(0);
  });

  it('lines above and below take their own edges, a second at one edge stacked after the first', () => {
    draw([LIMIT_LONG, NEAR, HIGH, { ...HIGH, price: '95000' }]);
    paint();
    const edges = shown().map((el) => [el.dataset.edge, el.style.insetBlockStart]);
    expect(edges).toEqual([
      ['below', '276px'],
      ['above', '4px'],
      ['above', '28px'],
    ]);
  });

  it('a tag never covers the label of a line drawn in view: it stands past it (the phone desk’s position line near the bottom)', () => {
    drawnLines = [45_200];
    draw([LIMIT_LONG]);
    paint();
    const tag = shown()[0]!;
    expect(tag.dataset.edge).toBe('below');
    expect(tag.style.insetBlockStart).toBe('252px');
  });

  // Catches: an order outside the view named on top of the tags in view, which the chart library moves apart from their own prices; both sit against the price scale and nothing but their rows keeps them apart.
  it('on the desk a tag stands past where the tags in view really land, not only past their prices', () => {
    lastPrice = 46_320;
    drawnLines = [46_300, 46_280, 46_260];
    act(() =>
      root.render(
        <SummitMode.Provider value>
          <OffRangeLines tick="0.1" host={host} lines={[LIMIT_LONG]} countsDown />
        </SummitMode.Provider>,
      ),
    );
    paint();
    expect(shown().map((el) => el.style.insetBlockStart)).toEqual(['180px']);
  });

  it('with no price scale drawn yet, nothing is named', () => {
    host.main.priceScale = () => ({ width: () => 0 }) as ReturnType<OffRangeHost['main']['priceScale']>;
    draw([LIMIT_LONG]);
    paint();
    expect(shown()).toHaveLength(0);
  });
});

describe('J-12921 a line priced into the band kept clear for the order strip is named under it, never drawn through it', () => {
  const IN_BAND: ChartOrderLine = { price: '50850', side: 'sell', title: 'Sell 0.05' };
  beforeEach(() => host.element.style.setProperty('--pc-clear-top', '2.75rem'));

  it('the line is hidden in the band and its tag stands under the band, naming it', () => {
    drawnLines = [50_850];
    draw([IN_BAND]);
    paint();
    expect(lineState.get(50_850)).toEqual({ lineVisible: false, axisLabelVisible: false });
    expect(shown()).toHaveLength(1);
    expect(shown()[0]!.dataset.edge).toBe('above');
    expect(shown()[0]!.style.insetBlockStart).toBe('48px');
    expect(shown()[0]!.textContent).toContain('Sell 0.05 · 50,850');
  });

  it('once the band is gone (a narrow room), the line is drawn again and loses its tag', () => {
    drawnLines = [50_850];
    draw([IN_BAND]);
    paint();
    host.element.style.removeProperty('--pc-clear-top');
    paint();
    expect(lineState.get(50_850)).toEqual({ lineVisible: true, axisLabelVisible: true });
    expect(shown()).toHaveLength(0);
  });

  it('a line under the band is drawn as before, and a line the room did not hand in (an alert) is never hidden', () => {
    drawnLines = [48_000, 50_900];
    draw([NEAR]);
    paint();
    expect(lineState.size).toBe(0);
    expect(shown()).toHaveLength(0);
  });
});

describe('the open drawing bar over the plot', () => {
  const box = (left: number, top: number, width: number, height: number) => () =>
    ({ left, top, right: left + width, bottom: top + height }) as DOMRect;
  const openBar = (left: number, width: number) => {
    const bar = document.createElement('div');
    bar.className = 'db-bar';
    bar.getBoundingClientRect = box(left, 48, width, 38);
    host.element.after(bar);
    return bar;
  };
  beforeEach(() => {
    host.element.style.setProperty('--pc-clear-top', '2.75rem');
    host.element.getBoundingClientRect = box(0, 0, 400, HEIGHT);
    Object.defineProperty(host.element, 'clientWidth', { value: 400 });
  });

  // Catches: a live order's tag under the drawing bar, where the trader can't see it; the bar is placed by CSS and the tag by the chart's paint, so no type links them.
  it('moves the tags of the orders above the view under it while it reaches them, and gives them back their place', () => {
    draw([HIGH]);
    const bar = openBar(40, 300);
    paint();
    expect(shown().map((el) => el.style.insetBlockStart)).toEqual(['90px']);
    bar.remove();
    paint();
    expect(shown().map((el) => el.style.insetBlockStart)).toEqual(['48px']);
    openBar(20, 120);
    paint();
    expect(shown().map((el) => el.style.insetBlockStart)).toEqual(['48px']);
  });
});

describe('tagPlaces', () => {
  const band = { height: 300, clearTop: 44, tag: 20 };
  it('starts under the order strip’s band at the top, and at the bottom edge below', () => {
    expect(tagPlaces('above', 2, band, [])).toEqual([48, 72]);
    expect(tagPlaces('below', 2, band, [])).toEqual([276, 252]);
  });
  it('steps past each label in view, and hides a tag with no room left', () => {
    expect(tagPlaces('below', 1, band, [286, 262])).toEqual([228]);
    expect(tagPlaces('above', 1, { ...band, height: 70 }, [58])).toEqual([null]);
  });
});

describe('edgeOf', () => {
  it('reads in view, above or below the pane', () => {
    expect(edgeOf(null, HEIGHT)).toBeNull();
    expect(edgeOf(150, HEIGHT)).toBeNull();
    expect(edgeOf(-1, HEIGHT)).toBe('above');
    expect(edgeOf(301, HEIGHT)).toBe('below');
    expect(edgeOf(10, 0)).toBeNull();
    expect(edgeOf(50, HEIGHT, 44)).toBe('above');
    expect(edgeOf(55, HEIGHT, 44)).toBeNull();
  });
});
