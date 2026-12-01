// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSeriesMarkers, type MarkersEngine } from './series-markers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
});

type Series = { name: string };

describe('useSeriesMarkers', () => {
  it('makes the markers once per series, sets new ones on each restart, and waits for the series', () => {
    const setMarkers = vi.fn();
    const createSeriesMarkers = vi.fn((_series: Series, _markers: string[]) => ({ setMarkers }));
    const engine: MarkersEngine<Series, string> = { createSeriesMarkers };
    function Chart({ series, marks, restart }: { series: Series | null; marks: string[]; restart: number }) {
      const lib = useRef(engine);
      const on = useRef<Series | null>(null);
      on.current = series;
      useSeriesMarkers(lib, on, () => marks, restart);
      return null;
    }
    act(() => root.render(<Chart series={null} marks={['a']} restart={1} />));
    expect(createSeriesMarkers).not.toHaveBeenCalled();
    const first = { name: 'first' };
    act(() => root.render(<Chart series={first} marks={['a']} restart={2} />));
    expect(createSeriesMarkers).toHaveBeenCalledWith(first, ['a']);
    act(() => root.render(<Chart series={first} marks={['b']} restart={2} />));
    expect(setMarkers).not.toHaveBeenCalled();
    act(() => root.render(<Chart series={first} marks={['b']} restart={3} />));
    expect(setMarkers).toHaveBeenCalledWith(['b']);
    const second = { name: 'second' };
    act(() => root.render(<Chart series={second} marks={['c']} restart={4} />));
    expect(createSeriesMarkers).toHaveBeenLastCalledWith(second, ['c']);
    expect(createSeriesMarkers).toHaveBeenCalledTimes(2);
  });
});
