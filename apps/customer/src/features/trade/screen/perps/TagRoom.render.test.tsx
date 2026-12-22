// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChartApi, ChartHost, ChartSeries } from '../../../charts';
import type { ChartOrderLine } from '../chart/PriceChart';
import { roomFor, TagRoom } from './TagRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fake = <T,>(part: Partial<T>): T => part as T;
type Scale = ReturnType<ChartApi['timeScale']>;
interface Painted {
  paneViews(): Array<{ renderer(): { draw(target: unknown): void } }>;
}
const LETTER_PX = 10;
const target = {
  useMediaCoordinateSpace: (draw: (scope: unknown) => void) =>
    draw({ context: { measureText: (text: string) => ({ width: text.length * LETTER_PX }) } }),
};

let root: Root;
let box: HTMLDivElement;
let titles: string[];
let view: { position: number; barSpacing: number; room: number; fits: number };
let painted: Painted[];
let host: ChartHost;

beforeEach(() => {
  titles = [];
  painted = [];
  view = { position: 44 / 8, barSpacing: 8, room: 44, fits: 0 };
  box = document.createElement('div');
  box.className = 'chart-body';
  const stage = document.createElement('div');
  const element = document.createElement('div');
  Object.defineProperty(element, 'clientWidth', { value: 660 });
  stage.append(element);
  const mount = document.createElement('div');
  box.append(stage, mount);
  document.body.append(box);
  const scale = fake<Scale>({
    options: () => ({ barSpacing: view.barSpacing, rightOffsetPixels: view.room }),
    scrollPosition: () => view.position,
    scrollToPosition: (position) => void (view.position = position),
    getVisibleLogicalRange: () => ({ from: 0, to: 90 }),
    fitContent: () => void (view.fits += 1),
    applyOptions: ({ rightOffsetPixels }) => {
      view.room = rightOffsetPixels as number;
      view.position = view.room / view.barSpacing;
    },
  });
  const main: ChartSeries = fake<ChartSeries>({
    attachPrimitive: (primitive) => void painted.push(primitive as Painted),
    detachPrimitive: () => undefined,
    priceScale: () => ({ width: () => 60 }),
    options: () => ({ lastValueVisible: true, title: '' }),
    priceLines: () => titles.map((title) => ({ options: () => ({ price: 1, axisLabelVisible: true, title }) })),
    getPane: () => ({ paneIndex: () => 0, getHeight: () => 300, getSeries: () => [main] }),
  });
  host = fake<ChartHost>({ element, main, chart: fake<ChartApi>({ timeScale: () => scale }) });
  root = createRoot(mount);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const LINES: ChartOrderLine[] = [{ price: '58640', side: 'buy', title: 'Buy 0.1' }];
const draw = (showsRange = false) => act(() => root.render(<TagRoom host={host} lines={LINES} showsRange={showsRange} />));
const paint = () => act(() => painted[0]!.paneViews()[0]!.renderer().draw(target));

describe('the room kept right of the newest candle for the order tags', () => {
  // Catches: a room narrower than the widest tag, or so wide that a small chart keeps no candles; it is plain arithmetic on widths, so any number type-checks.
  it('is as wide as the widest tag and a gap, never less than an empty chart’s, never more than half the plot', () => {
    expect(roomFor([], 600)).toBe(44);
    expect(roomFor([20], 600)).toBe(44);
    expect(roomFor([60.2, 131.4], 600)).toBe(140);
    expect(roomFor([131.4], 200)).toBe(100);
  });

  // Catches: an order placed while the chart is open whose tag lands on the newest candle; its width is known only once the browser has measured the words.
  it('grows with a new order’s tag, and the chart resting at its newest candle moves with it', () => {
    draw();
    paint();
    expect(view).toMatchObject({ room: 44, position: 5.5 });
    titles = ['Sell 0.1', 'Take profit'];
    paint();
    expect(view.room).toBe(130);
    expect(view.position * view.barSpacing).toBe(130);
    expect(box.querySelector<HTMLElement>('div')!.style.getPropertyValue('--pc-tag-room')).toBe('130px');
  });

  // Catches: a picked range losing its first candles to the room, or a chart opened on an interval whose candles all fit squeezed to other widths; both show their first candle, so only the pick tells them apart.
  it('fits a picked range again, and leaves an interval’s candles as wide as they opened', () => {
    titles = ['Take profit'];
    draw();
    paint();
    expect(view).toMatchObject({ room: 130, fits: 0 });
    titles = ['Take profit sell'];
    draw(true);
    paint();
    expect(view).toMatchObject({ room: 180, fits: 1 });
  });

  // Catches: a chart the trader scrolled back thrown to the newest candle when an order is placed or filled; the library's option moves the view by itself.
  it('leaves a chart scrolled back, or drawn over the newest candle by hand, where it is', () => {
    draw();
    for (const position of [-120, 1, 40]) {
      view.position = position;
      titles = [...titles, 'Sell 0.1 more'.repeat(titles.length + 1)];
      paint();
      expect(view.position).toBe(position);
    }
  });
});
