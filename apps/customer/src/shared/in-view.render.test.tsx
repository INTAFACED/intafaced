// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useInView } from './in-view';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const observers: FakeObserver[] = [];
class FakeObserver {
  observed: Element[] = [];
  disconnected = false;
  constructor(
    readonly callback: (entries: { isIntersecting: boolean }[]) => void,
    readonly options: { threshold?: number },
  ) {
    observers.push(this);
  }
  observe(node: Element) {
    this.observed.push(node);
  }
  disconnect() {
    this.disconnected = true;
  }
}
const original = globalThis.IntersectionObserver;
beforeEach(() => {
  observers.length = 0;
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeObserver;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = original;
});

describe('useInView', () => {
  it('watches the element, reports the latest callback, and stops when it goes', () => {
    const seen: string[] = [];
    function Probe({ label }: { label: string }) {
      const ref = useRef<HTMLDivElement>(null);
      useInView(ref, (inView) => seen.push(`${label}:${inView}`), 0.1);
      return <div ref={ref} />;
    }
    act(() => root.render(<Probe label="a" />));
    expect(observers).toHaveLength(1);
    expect(observers[0]!.observed).toEqual([host.firstChild]);
    expect(observers[0]!.options.threshold).toBe(0.1);
    act(() => root.render(<Probe label="b" />));
    act(() => observers[0]!.callback([{ isIntersecting: true }]));
    act(() => observers[0]!.callback([{ isIntersecting: false }]));
    expect(seen).toEqual(['b:true', 'b:false']);
    expect(observers).toHaveLength(1);
    act(() => root.render(<></>));
    expect(observers[0]!.disconnected).toBe(true);
  });
});
