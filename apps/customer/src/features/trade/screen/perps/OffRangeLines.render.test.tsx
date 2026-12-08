// @vitest-environment happy-dom
// A resting order priced outside the chart's view (a limit long at 20,000 under a chart around 48,000) is named at the
// plot's edge, so "Show open orders" and its Limit tick change what a person sees, while Auto-scale fits the candles alone.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChartOrderLine } from '../chart/PriceChart';
import { edgeOf, OffRangeLines, tagPlaces, type OffRangeHost } from './OffRangeLines';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Painted {
  paneViews(): Array<{ renderer(): { draw(): void } }>;
}

/** The price pane shows 45,000 (its bottom, 300px) to 51,500 (its top). */
const HEIGHT = 300;
const yOf = (price: number) => ((51_500 - price) / 6_500) * HEIGHT;

let box: HTMLDivElement;
let root: Root;
let attached: Painted[];
let host: OffRangeHost;
/** The prices of the lines the chart draws itself. */
let drawnLines: number[];

beforeEach(() => {
  attached = [];
  drawnLines = [];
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
      priceLines: () => drawnLines.map((price) => ({ options: () => ({ price, axisLabelVisible: true }) })),
      getPane: () => ({ paneIndex: () => 0 }),
    },
  } as OffRangeHost;
  root = createRoot(mount);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const LIMIT_LONG: ChartOrderLine = { price: '20000', side: 'buy', title: 'Limit buy 0.001' };
const NEAR: ChartOrderLine = { price: '48000', side: 'sell', title: 'Limit sell 0.001' };
const HIGH: ChartOrderLine = { price: '90000', side: 'sell', title: 'Limit sell 0.002' };

const draw = (lines: ChartOrderLine[]) => act(() => root.render(<OffRangeLines host={host} lines={lines} />));
const paint = () => act(() => attached.forEach((p) => p.paneViews()[0]!.renderer().draw()));
const tags = () => [...box.querySelectorAll<HTMLElement>('[data-testid="chart-off-range-line"]')];
const shown = () => tags().filter((el) => !el.hidden);

describe('a line outside the chart’s view is named at its edge (#14551, #14548)', () => {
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
    // A tag is 20px; 4px from the edge and between tags (the test DOM has no order strip's band).
    expect(edges).toEqual([
      ['below', '276px'],
      ['above', '4px'],
      ['above', '28px'],
    ]);
  });

  it('a tag never covers the label of a line drawn in view: it stands past it (the phone desk’s position line near the bottom)', () => {
    // A position line drawn by the chart at 45,200 (about 286px down a 300px pane): its label covers 276 to 296.
    drawnLines = [45_200];
    draw([LIMIT_LONG]);
    paint();
    const tag = shown()[0]!;
    expect(tag.dataset.edge).toBe('below');
    expect(tag.style.insetBlockStart).toBe('252px');
  });

  it('with no price scale drawn yet, nothing is named', () => {
    host.main.priceScale = () => ({ width: () => 0 }) as ReturnType<OffRangeHost['main']['priceScale']>;
    draw([LIMIT_LONG]);
    paint();
    expect(shown()).toHaveLength(0);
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
  });
});
