// @vitest-environment happy-dom
import { act, useMemo } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useChartPart } from './chart-part';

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

describe('useChartPart', () => {
  it('draws on arrival, hands what it drew to the next draw on a new scene or host, and erases it when the room goes', () => {
    const seen: string[] = [];
    let made = 0;
    function Probe({ host, value, other }: { host: string | null; value: number; other: number }) {
      const scene = useMemo(() => ({ value }), [value]);
      useChartPart<string, { host: string; n: number }>(host, scene, {
        draw: (now, before) => {
          seen.push(`draw:${now ?? '-'}:${before ? `${before.host}#${before.n}` : '-'}:${value}:${other}`);
          if (!now) return null;
          if (before && before.host === now) return before;
          made += 1;
          return { host: now, n: made };
        },
        erase: (drawn) => seen.push(`erase:${drawn.host}#${drawn.n}`),
      });
      return null;
    }
    act(() => root.render(<Probe host="a" value={1} other={0} />));
    // A render with the same host and scene draws nothing again, whatever else changed.
    act(() => root.render(<Probe host="a" value={1} other={1} />));
    act(() => root.render(<Probe host="a" value={2} other={1} />));
    act(() => root.render(<Probe host="b" value={2} other={1} />));
    act(() => root.render(<Probe host={null} value={2} other={1} />));
    act(() => root.render(<Probe host="c" value={3} other={1} />));
    act(() => root.render(<span />));
    expect(seen).toEqual(['draw:a:-:1:0', 'draw:a:a#1:2:1', 'draw:b:a#1:2:1', 'draw:-:b#2:2:1', 'draw:c:-:3:1', 'erase:c#3']);
  });

  it('erases nothing when nothing is drawn as the room goes', () => {
    const seen: string[] = [];
    function Probe() {
      useChartPart<string, string>(null, null, { draw: () => null, erase: (drawn) => seen.push(drawn) });
      return null;
    }
    act(() => root.render(<Probe />));
    act(() => root.render(<span />));
    expect(seen).toEqual([]);
  });
});
