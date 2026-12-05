// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIntersecting } from './intersection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

type Watch = { callback: IntersectionObserverCallback; options?: IntersectionObserverInit; observed: Element[]; disconnected: boolean };
let watches: Watch[] = [];

beforeEach(() => {
  watches = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      watch: Watch;
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.watch = { callback, options, observed: [], disconnected: false };
        watches.push(this.watch);
      }
      observe(target: Element) {
        this.watch.observed.push(target);
      }
      disconnect() {
        this.watch.disconnected = true;
      }
    },
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Probe({ active, seen }: { active: boolean; seen: boolean[] }) {
  useIntersecting(
    () => document.getElementById('about'),
    active,
    '-30% 0px -50% 0px',
    (inView) => seen.push(inView),
  );
  return <section id="about" />;
}

describe('useIntersecting', () => {
  it('watches the element while active, tells whether it is in view, and stops when inactive', () => {
    const seen: boolean[] = [];
    act(() => root.render(<Probe active seen={seen} />));
    expect(watches).toHaveLength(1);
    const [watch] = watches;
    expect(watch!.observed).toEqual([document.getElementById('about')]);
    expect(watch!.options?.rootMargin).toBe('-30% 0px -50% 0px');
    act(() => watch!.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    act(() => watch!.callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(seen).toEqual([true, false]);
    act(() => root.render(<Probe active={false} seen={seen} />));
    expect(watch!.disconnected).toBe(true);
    expect(watches).toHaveLength(1);
  });
});
