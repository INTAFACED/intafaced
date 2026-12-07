// @vitest-environment happy-dom
// The desk chart's bar replay (J-charts-desk-08 #5): it draws the bars it froze up to its cut, never changes the bars
// held, and ends when the chart moves to another market, interval or price source, so it never runs over a chart it was
// not started on.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Candle } from '../../../data/types';
import { useDeskReplay } from './DeskBarReplay';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bars: readonly Candle[] = Array.from({ length: 10 }, (_, i) => ({
  t: i * 60_000,
  o: '1',
  h: '2',
  l: '0.5',
  c: String(i),
  v: '1',
  filled: false,
}));

let seen: ReturnType<typeof useDeskReplay>;
let root: Root;
let box: HTMLDivElement;

function Probe({ chartKey }: { chartKey: string }) {
  seen = useDeskReplay(chartKey);
  return null;
}

beforeEach(() => {
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});

afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe('useDeskReplay', () => {
  it('draws the frozen bars up to the cut, steps one bar, and leaves the bars held as they were', () => {
    act(() => root.render(<Probe chartKey="BTC-PERP:1h:last" />));
    expect(seen.drawn(bars)).toBe(bars);
    act(() => seen.start(bars, 3, 4));
    expect(seen.active?.speed).toBe(4);
    expect(seen.drawn(bars)?.map((bar) => bar.c)).toEqual(['0', '1', '2', '3']);
    act(() => seen.controls.step());
    expect(seen.drawn(bars)?.map((bar) => bar.c)).toEqual(['0', '1', '2', '3', '4']);
    expect(bars).toHaveLength(10);
    act(() => seen.controls.exit());
    expect(seen.drawn(bars)).toBe(bars);
  });

  it('ends a replay when the chart moves to another market, interval or price source', () => {
    act(() => root.render(<Probe chartKey="BTC-PERP:1h:last" />));
    act(() => seen.start(bars, 3, 1));
    expect(seen.active).not.toBeNull();
    act(() => root.render(<Probe chartKey="BTC-PERP:1h:mark" />));
    expect(seen.active).toBeNull();
    expect(seen.controls.replay).toBeNull();
    expect(seen.drawn(bars)).toBe(bars);
    // Back on the first chart, the ended replay does not come back.
    act(() => root.render(<Probe chartKey="BTC-PERP:1h:last" />));
    expect(seen.active).toBeNull();
  });

  it('counts each start, so every replay opens the chart afresh on its own cut', () => {
    act(() => root.render(<Probe chartKey="BTC-PERP:1h:last" />));
    act(() => seen.start(bars, 3, 1));
    const first = seen.run;
    act(() => seen.controls.exit());
    act(() => seen.start(bars, 3, 1));
    expect(seen.run).toBe(first + 1);
  });
});
