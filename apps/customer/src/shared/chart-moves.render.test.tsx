// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useChartMoves, type MovingChart } from './chart-moves';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

type Param = { time?: number };
type Range = { from: number; to: number };

function chart(name: string, log: string[]) {
  const moves = new Set<(param: Param) => void>();
  const ranges = new Set<(range: Range | null) => void>();
  const api: MovingChart<Param, Range> & { move(param: Param): void; range(range: Range | null): void } = {
    subscribeCrosshairMove: (h) => (log.push(`sub-move:${name}`), moves.add(h)),
    unsubscribeCrosshairMove: (h) => (log.push(`unsub-move:${name}`), moves.delete(h)),
    timeScale: () => ({
      subscribeVisibleTimeRangeChange: (h) => (log.push(`sub-range:${name}`), ranges.add(h)),
      unsubscribeVisibleTimeRangeChange: (h) => (log.push(`unsub-range:${name}`), ranges.delete(h)),
    }),
    move: (param) => moves.forEach((h) => h(param)),
    range: (range) => ranges.forEach((h) => h(range)),
  };
  return api;
}

describe('useChartMoves', () => {
  it('tells the latest handlers each chart’s moves by index, and subscribes again only when a chart changes', () => {
    const log: string[] = [];
    const a = chart('a', log);
    const b = chart('b', log);
    const c = chart('c', log);
    function Probe({ charts, tag, ranges = true }: { charts: (typeof a | null)[]; tag: string; ranges?: boolean }) {
      useChartMoves<Param, Range>(charts, {
        onCrosshair: (i, param) => log.push(`${tag}:move:${i}:${param.time ?? '-'}`),
        ...(ranges ? { onRange: (i: number, range: Range | null) => log.push(`${tag}:range:${i}:${range ? range.from : '-'}`) } : {}),
      });
      return null;
    }
    act(() => root.render(<Probe charts={[a, null]} tag="one" />));
    a.move({ time: 5 });
    act(() => root.render(<Probe charts={[a, null]} tag="two" />));
    a.range({ from: 1, to: 2 });
    act(() => root.render(<Probe charts={[a, b]} tag="two" />));
    b.move({});
    act(() => root.render(<Probe charts={[c, b]} tag="two" />));
    a.move({ time: 6 });
    c.range(null);
    act(() => root.render(<span />));
    expect(log).toEqual([
      'sub-move:a',
      'sub-range:a',
      'one:move:0:5',
      'two:range:0:1',
      'unsub-move:a',
      'unsub-range:a',
      'sub-move:a',
      'sub-range:a',
      'sub-move:b',
      'sub-range:b',
      'two:move:1:-',
      'unsub-move:a',
      'unsub-range:a',
      'unsub-move:b',
      'unsub-range:b',
      'sub-move:c',
      'sub-range:c',
      'sub-move:b',
      'sub-range:b',
      'two:range:0:-',
      'unsub-move:c',
      'unsub-range:c',
      'unsub-move:b',
      'unsub-range:b',
    ]);
  });

  it('subscribes no handler that was not given', () => {
    const log: string[] = [];
    const a = chart('a', log);
    function Probe() {
      useChartMoves<Param, Range>([a], { onCrosshair: (_i, param) => log.push(`move:${param.time}`) });
      return null;
    }
    act(() => root.render(<Probe />));
    a.range({ from: 1, to: 2 });
    a.move({ time: 3 });
    act(() => root.render(<span />));
    expect(log).toEqual(['sub-move:a', 'move:3', 'unsub-move:a']);
  });
});
