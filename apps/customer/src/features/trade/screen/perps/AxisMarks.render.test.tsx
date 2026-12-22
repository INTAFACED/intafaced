// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AxisMarks } from './AxisMarks';
import type { OffRangeHost } from './OffRangeLines';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HEIGHT = 200;
type Primitive = { paneViews(): { renderer(): { draw(): void } }[] };
type Options = { price: number; lineVisible: boolean; axisLabelVisible: boolean };

let el: HTMLDivElement;
let root: Root;
let attached: Primitive[];
let lines: Options[];
let changes: number;
beforeEach(() => {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  attached = [];
  changes = 0;
  lines = [100, 105, 160, 400].map((price) => ({ price, lineVisible: true, axisLabelVisible: true }));
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const host = (): OffRangeHost => ({
  element: el,
  chart: { panes: () => [{ paneIndex: () => 0, getHeight: () => HEIGHT }] },
  main: {
    getPane: () => ({ paneIndex: () => 0, getHeight: () => HEIGHT, getSeries: () => [] }),
    options: () => ({}),
    lastValueData: () => ({ noData: true }),
    priceScale: () => ({ width: () => 64 }) as ReturnType<OffRangeHost['main']['priceScale']>,
    priceToCoordinate: (price) => price,
    priceLines: () =>
      lines.map((options) => ({
        options: () => options,
        applyOptions: (next) => {
          changes += 1;
          Object.assign(options, next);
        },
      })),
    attachPrimitive: (primitive) => void attached.push(primitive as Primitive),
    detachPrimitive: () => undefined,
  },
});
const draw = () => {
  for (const primitive of attached) for (const view of primitive.paneViews()) view.renderer().draw();
};
const shown = () => lines.map(({ lineVisible, axisLabelVisible }) => (axisLabelVisible ? 'labelled' : lineVisible ? 'line' : 'out'));

// Catches: a small chart whose order labels cover the last price, one that redraws itself for ever because each draw changes a line again, or one that stays without its lines after it is made large; none of these throws or shows in a type.
it('a small chart labels what has room beside the last price, settles at once, and gives every line back when it grows', () => {
  const on = host();
  act(() => root.render(<AxisMarks host={on} on last="50" countsDown={false} />));
  act(draw);
  expect(shown()).toEqual(['labelled', 'line', 'labelled', 'out']);
  const settled = changes;
  act(draw);
  expect(changes).toBe(settled);
  act(() => root.render(<AxisMarks host={on} on={false} last="50" countsDown={false} />));
  act(draw);
  expect(shown()).toEqual(['labelled', 'labelled', 'labelled', 'labelled']);
});
