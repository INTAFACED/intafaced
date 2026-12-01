// @vitest-environment happy-dom
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLifetime } from './lifetime';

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

describe('useLifetime', () => {
  it('is true from the first render, runs the latest onLeave as the room leaves, and is false after', () => {
    let alive: RefObject<boolean> | null = null;
    const seenInRender: boolean[] = [];
    const left: string[] = [];
    function Probe({ label }: { label: string }) {
      const ref = useLifetime(() => left.push(label));
      seenInRender.push(ref.current);
      alive = ref;
      return null;
    }
    act(() => root.render(<Probe label="a" />));
    act(() => root.render(<Probe label="b" />));
    expect(seenInRender).toEqual([true, true]);
    expect(alive!.current).toBe(true);
    expect(left).toEqual([]);
    act(() => root.render(<></>));
    expect(alive!.current).toBe(false);
    expect(left).toEqual(['b']);
  });

  it('runs onLeave for the old key when the key changes, and stays true for the new one', () => {
    let alive: RefObject<boolean> | null = null;
    const left: string[] = [];
    function Probe({ order }: { order: string }) {
      alive = useLifetime(() => left.push(order), order);
      return null;
    }
    act(() => root.render(<Probe order="a" />));
    act(() => root.render(<Probe order="a" />));
    expect(left).toEqual([]);
    act(() => root.render(<Probe order="b" />));
    expect(left).toEqual(['b']);
    expect(alive!.current).toBe(true);
  });
});
