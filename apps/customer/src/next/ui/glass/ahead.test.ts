// @vitest-environment happy-dom
import { Activity, act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { BoxesAhead } from '../../base/boxes-ahead.tsx';
import { useSize } from '../columns/kit.tsx';
import { getReady } from './ahead.ts';
import { startLiquid, type Liquid } from './liquid.ts';
import { look } from './tone.ts';

const search = vi.hoisted(() => ({ asked: 0 }));
vi.mock('./found.tsx', () => {
  search.asked += 1;
  return { Found: () => null };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
});

/** The test's own clock: getting ready is mostly waiting for a hand that rests and for a page that no longer changes. */
const CLOCK = ['setTimeout', 'clearTimeout', 'performance'] as const;

const alone = (on: boolean): void => void ((globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = on);

/** Home as the page builds it behind the desk: all of it there, and hidden. */
function built(): { ink: HTMLCanvasElement; home: HTMLElement; asked: Record<string, number> } {
  document.body.style.zoom = '0.8';
  document.body.innerHTML = `
    <main class="summit"></main>
    <canvas class="pool" data-calm="0.8" style="display: none !important"></canvas>
    <div class="glass" style="display: none !important">
      <header class="bar"></header>
      <main><div class="home"><section class="hero" style="color: red"><img loading="lazy"></section><section class="own"></section><section class="shut" style="display: none"></section></div></main>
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
  return { ink, home: document.querySelector('.glass')!, asked };
}

// Catches: the first way Home from the desk standing still for a quarter of a second, because the browser fetched Home's letters, measured each of them and drew
// everything for the first time in the middle of the fold; and a Home that somebody on the desk can see, find or press.
it('what a browser does only at the first showing of Home is done before somebody goes there, and nobody meets it', async () => {
  vi.useFakeTimers({ toFake: [...CLOCK] });
  const { ink, home, asked } = built(),
    load = vi.fn(async () => []),
    before = document.body.innerHTML,
    shown: string[] = [];
  let within: ShadowRoot | undefined;
  vi.stubGlobal('requestIdleCallback', (go: () => void) => setTimeout(go, 0));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, how) {
    expect(how.mode).toBe('closed');
    return (within = attach.call(this, how));
  });
  vi.stubGlobal('requestAnimationFrame', (go: () => void) => {
    const frame = within?.host as HTMLElement | undefined;
    if (frame?.isConnected) {
      const stands = (el: Element): boolean => !el.closest<HTMLElement>('[style*="display: none"]'),
        { style } = frame;
      expect([frame.inert, frame.getAttribute('aria-hidden'), style.opacity, style.pointerEvents]).toEqual([true, 'true', '0.001', 'none']);
      expect(document.querySelectorAll('.glass')).toHaveLength(1);
      expect(home.style.display).toBe('none');
      // The page waits for every answer of the graphics chip: the liquid has all of its own before the chip gets the copy to draw.
      expect(asked['drawArraysInstanced']).toBe(1);
      shown.push(
        [...within!.querySelectorAll('.bar, .hero, .own, .shut')]
          .filter(stands)
          .map((el) => el.className)
          .join(),
      );
    }
    return setTimeout(go, 0);
  });
  const over = new AbortController();
  const all = getReady(1, over.signal);
  await vi.advanceTimersByTimeAsync(5_000);
  await all;
  over.abort();
  expect(load.mock.calls.flat().join()).toContain('Glass');
  // Its search, too: Home asked for those files in the middle of the press that led there.
  await vi.dynamicImportSettled();
  expect(search.asked).toBe(1);
  // One part after the other, each for two pictures, and nothing of what Home itself keeps hidden.
  expect(shown).toEqual(['bar', 'bar', 'hero', 'hero', 'own', 'own']);
  // Nothing of it changed, but that the browser fetches its signs also while it is hidden.
  expect(document.body.innerHTML.replace(/ (width|height)="\d+"/g, '')).toBe(before.replace('lazy', 'eager'));
  expect(asked['linkProgram']).toBe(4);
  expect(asked['drawArraysInstanced']).toBe(1);

  // Going there takes over that very liquid: nothing is translated anew, and what is drawn already stays.
  Object.defineProperties(ink, { clientWidth: { value: innerWidth }, clientHeight: { value: innerHeight } });
  const got: Liquid[] = [],
    stop = startLiquid(ink, { begin: (l) => got.push(l), gone: () => undefined, fail: () => undefined });
  expect(got).toHaveLength(1);
  got[0]!.calm = 0.8;
  got[0]!.tone(look.read());
  const drawn = asked['drawArrays']!;
  got[0]!.redraw();
  expect(asked['drawArrays']! - drawn).toBe(1);
  expect(asked['linkProgram']).toBe(4);
  got[0]!.close();
  stop();
});

// Catches: a desk that is held up while somebody trades on it, and a copy of Home that stays when somebody goes there in the middle of it.
it('it waits for a hand that rests, and all of it is gone the moment somebody goes there', async () => {
  vi.useFakeTimers();
  const { asked } = built(),
    // The liquid gives its hidden canvas a size, and that may stay.
    page = (): string => document.body.innerHTML.replace(/ (width|height)="\d+"/g, ''),
    before = page(),
    over = new AbortController();
  vi.stubGlobal('requestIdleCallback', (go: () => void) => setTimeout(go, 0));
  vi.stubGlobal('requestAnimationFrame', (go: () => void) => setTimeout(go, 16));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
  const all = getReady(1, over.signal);
  for (let i = 0; i < 10; i++) {
    window.dispatchEvent(new Event('pointermove'));
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(page()).toBe(before);
  expect(asked).toEqual({});
  for (let i = 0; i < 100 && page() === before; i++) await vi.advanceTimersByTimeAsync(5);
  expect(page()).not.toBe(before);
  over.abort();
  expect(page()).toBe(before);
  await vi.advanceTimersByTimeAsync(5_000);
  await all;
  expect(page()).toBe(before);
});

// Catches: a Home built ahead with three lines in each of its lists, because a hidden one has no size: the others and their signs then came in the fold.
it('a list of the hidden Home holds all of its lines before anybody sees it', async () => {
  vi.useFakeTimers({ toFake: [...CLOCK] });
  vi.stubGlobal('requestIdleCallback', (go: () => void) => setTimeout(go, 0));
  vi.stubGlobal('requestAnimationFrame', (go: () => void) => setTimeout(go, 0));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  let drawn = 0;
  const List = () => {
    const [box, { h: high }] = useSize<HTMLDivElement>('before paint', 'list');
    drawn += 1;
    return h(
      'div',
      { ref: box, 'data-ahead': 'list' },
      Array.from({ length: Math.max(3, Math.floor(high / 30)) }, (_, i) => h('p', { key: i })),
    );
  };
  document.body.innerHTML = '<div></div>';
  const root = createRoot(document.body.firstElementChild!),
    home = h('div', { className: 'glass' }, h(List)),
    both = h(Fragment, null, h('canvas', { className: 'pool' }), home),
    show = (mode: 'hidden' | 'visible') => act(async () => root.render(h(BoxesAhead, { children: h(Activity, { mode, children: both }) })));
  alone(true);
  await show('hidden');
  const lines = (): number => document.querySelectorAll('.glass p').length,
    over = new AbortController();
  expect(lines()).toBe(3);
  // Enough of it: what is drawn after that needs a real canvas.
  alone(false);
  const all = getReady(1, over.signal).catch(() => undefined);
  for (let i = 0; i < 100 && lines() !== 20; i++) await vi.advanceTimersByTimeAsync(5);
  expect(lines()).toBe(20);
  over.abort();
  await vi.advanceTimersByTimeAsync(5_000);
  await all;
  alone(true);
  const before = drawn;
  await show('visible');
  expect([lines(), drawn - before]).toEqual([20, 0]);
  await act(async () => root.unmount());
});
