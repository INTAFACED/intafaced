// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { getReady } from './ahead.ts';
import { startLiquid, type Liquid } from './liquid.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
});

/** Home as the page builds it behind the desk: all of it there, and hidden. */
function built(): { ink: HTMLCanvasElement; root: HTMLElement; asked: Record<string, number> } {
  document.documentElement.style.zoom = '0.8';
  document.body.innerHTML = `
    <main class="summit"></main>
    <canvas class="pool" style="display: none !important"></canvas>
    <div class="glass" style="display: none !important">
      <header class="bar"></header>
      <main><div class="home"><section class="hero" style="color: red"></section><section class="own"></section></div></main>
    </div>`;
  const ink = document.querySelector('canvas')!,
    asked: Record<string, number> = {},
    gl = new Proxy(
      {},
      {
        get: (_, k) => {
          if (k === 'getExtension') return () => null;
          if (k === 'isContextLost') return () => false;
          if (typeof k !== 'string' || /^[A-Z]/.test(k)) return 1;
          return () => {
            asked[k] = (asked[k] ?? 0) + 1;
            return 1;
          };
        },
      },
    );
  ink.getContext = (() => gl) as never;
  return { ink, root: document.querySelector('.glass')!, asked };
}

// Catches: the first way Home from the desk standing still for a quarter of a second, because the browser fetched Home's letters, measured each of them and drew
// the liquid for the first time in the middle of the fold.
it('what a browser does only at the first showing of Home is done before somebody goes there, and nobody sees it', async () => {
  const { ink, root, asked } = built(),
    load = vi.fn(async () => []),
    before = document.body.innerHTML,
    laidOut: string[] = [];
  vi.stubGlobal('requestIdleCallback', (go: () => void) => setTimeout(go, 0));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    // It is laid out at Home's own size while the page still has that of the desk, and it can't be seen.
    if (root.contains(this)) laidOut.push(`${this.className} ${root.style.display || 'there'} ${root.style.visibility} ${root.style.zoom}`);
    return new DOMRect(0, 0, 10, 10);
  });
  const over = new AbortController();
  await getReady(1, over.signal);
  over.abort();
  expect(load.mock.calls.flat().join()).toContain('Glass');
  expect(laidOut).toEqual(['bar', 'hero', 'own'].map((name) => `${name} there hidden 1.25`));
  expect(document.body.innerHTML.replace(/ (width|height)="\d+"/g, '')).toBe(before);
  const { linkProgram, drawArrays, drawArraysInstanced } = asked;
  expect([linkProgram, drawArrays! > 0, drawArraysInstanced]).toEqual([4, true, 1]);

  // Going there takes over that very liquid: nothing is translated or made anew.
  const got: Liquid[] = [],
    stop = startLiquid(ink, { begin: (l) => got.push(l), gone: () => undefined, fail: () => undefined });
  expect(got).toHaveLength(1);
  expect(asked['linkProgram']).toBe(4);
  got[0]!.close();
  stop();
});

// Catches: a desk that is held up while somebody trades on it, and work on a Home that somebody has already gone to.
it('it waits for a hand that rests, and ends when somebody goes there', async () => {
  vi.useFakeTimers();
  const over = new AbortController(),
    { asked } = built(),
    // The first step is taken, and in that very moment somebody goes Home.
    read = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => (over.abort(), new DOMRect()));
  vi.stubGlobal('requestIdleCallback', (go: () => void) => setTimeout(go, 0));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
  const all = getReady(1, over.signal);
  for (let i = 0; i < 10; i++) {
    window.dispatchEvent(new Event('pointermove'));
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5_000);
  await all;
  expect(read).toHaveBeenCalledOnce();
  expect(asked['linkProgram']).toBeUndefined();
  vi.useRealTimers();
});
