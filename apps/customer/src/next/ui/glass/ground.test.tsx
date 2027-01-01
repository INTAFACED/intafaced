// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Liquid } from './liquid.ts';
import type { Pool } from './lens.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const drawn = (): Liquid => {
  const some: Partial<Liquid> = {
    canvas: document.createElement('canvas'),
    after: new Set<() => void>(),
    cover: () => () => undefined,
    touch: () => undefined,
    redraw: () => undefined,
  };
  return some as Liquid;
};

// Catches: a trade open on a laptop that wakes up, with the page behind it showing through its chart and its figures.
test('an open sheet is drawn by the liquid that comes back after the graphics start anew', async () => {
  vi.stubGlobal(
    'CanvasRenderingContext2D',
    class {
      get filter() {
        return 'none';
      }
    },
  );
  vi.resetModules();
  const { PoolIs, stand, useLens } = await import('./lens.tsx');
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    first = drawn(),
    second = drawn(),
    pool: { -readonly [K in keyof Pool]: Pool[K] } = { liquid: first, stir: () => undefined, add: () => () => undefined };
  function Sheet() {
    const lens = useLens<HTMLDivElement>(12);
    return (
      <div ref={lens.ref} style={lens.style}>
        {lens.filter}
      </div>
    );
  }
  try {
    let leave = stand(pool);
    act(() =>
      root.render(
        <PoolIs.Provider value={pool}>
          <Sheet />
        </PoolIs.Provider>,
      ),
    );
    expect(first.after.size).toBe(1);
    act(() => {
      pool.liquid = null;
      leave();
    });
    // Until it is back the browser frosts the page behind by itself.
    expect([first.after.size, box.querySelector('canvas')]).toEqual([0, null]);
    act(() => {
      pool.liquid = second;
      leave = stand(pool);
    });
    expect([second.after.size, !!box.querySelector('canvas')]).toEqual([1, true]);
    leave();
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});
