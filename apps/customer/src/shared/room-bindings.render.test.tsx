// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRestart, useSeriesPriceLines } from './chart-binding';
import { useDeviceStored } from './device-stored';
import { useFocusTrap } from './focus-trap';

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
  vi.useRealTimers();
  localStorage.clear();
});

describe('useSeriesPriceLines', () => {
  it('removes the held lines and draws again on a restart, and does nothing with no series', () => {
    const created: unknown[] = [];
    const removed: unknown[] = [];
    let id = 0;
    const series = {
      createPriceLine: (options: Record<string, unknown>) => {
        const line = { id: ++id, ...options };
        created.push(line);
        return line;
      },
      removePriceLine: (line: unknown) => removed.push(line),
    };
    function Probe({ price, withSeries }: { price: number; withSeries: boolean }) {
      const target = useRef(withSeries ? series : null);
      target.current = withSeries ? series : null;
      const held = useRef<unknown[]>([]);
      useSeriesPriceLines(target, held, () => [{ price }], useRestart([price, withSeries]));
      return null;
    }
    act(() => root.render(<Probe price={1} withSeries={false} />));
    expect(created).toEqual([]);
    act(() => root.render(<Probe price={1} withSeries />));
    act(() => root.render(<Probe price={2} withSeries />));
    expect(created).toEqual([
      { id: 1, price: 1 },
      { id: 2, price: 2 },
    ]);
    expect(removed).toEqual([{ id: 1, price: 1 }]);
  });
});

describe('useDeviceStored', () => {
  it('reads per key, writes back after every change, and reports a refused write', () => {
    localStorage.setItem('k:a', '["x"]');
    let set: ((update: string[] | ((current: string[]) => string[])) => void) | undefined;
    const shown: string[][] = [];
    const failures: string[] = [];
    function Probe({ id }: { id: string }) {
      const [value, setValue] = useDeviceStored<string[]>(
        `k:${id}`,
        () => JSON.parse(localStorage.getItem(`k:${id}`) ?? '[]') as string[],
        () => failures.push(id),
      );
      set = setValue;
      shown.push(value);
      return null;
    }
    act(() => root.render(<Probe id="a" />));
    act(() => set!((current) => [...current, 'y']));
    expect(localStorage.getItem('k:a')).toBe('["x","y"]');
    act(() => root.render(<Probe id="b" />));
    expect(shown.at(-1)).toEqual([]);
    expect(localStorage.getItem('k:b')).toBe('[]');
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    act(() => set!(['z']));
    write.mockRestore();
    expect(failures).toEqual(['b']);
    expect(shown.at(-1)).toEqual(['z']);
  });
});

describe('useFocusTrap', () => {
  it('makes the rest inert, focuses the start element, closes on Escape and puts everything back', () => {
    const outside = document.createElement('button');
    document.body.prepend(outside);
    outside.focus();
    const escaped: string[] = [];
    function Probe({ active }: { active: boolean }) {
      const pane = useRef<HTMLElement>(null);
      useFocusTrap(pane, active, () => escaped.push('escape'), '.start');
      return (
        <section ref={pane} tabIndex={-1}>
          <button className="start">start</button>
        </section>
      );
    }
    act(() => root.render(<Probe active />));
    expect(outside.inert).toBe(true);
    expect(document.activeElement?.className).toBe('start');
    act(() => {
      host.querySelector('section')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(escaped).toEqual(['escape']);
    act(() => root.render(<Probe active={false} />));
    expect(outside.inert).toBe(false);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
