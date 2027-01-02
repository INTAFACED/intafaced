// @vitest-environment happy-dom
/** The boxes of a desk that is left and opened again. They stay in the page, so the way there and back has nothing to build. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { Activity, act, useContext, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import { DeskSize } from '../../../base/desk-entry.ts';
import { zoomPage } from '../../../base/page-zoom.ts';
import { layOutHidden, leaving, wake } from '../../../base/rest.ts';
import { way } from '../../../base/way.ts';
import { Engine, Shell } from '../core.tsx';
import { FrameContext } from '../parts';
import { Bench, Desk } from './Boxes.tsx';

const drawn = vi.hoisted(() => [] as string[]);
vi.mock('../parts/index', async () => {
  const { KINDS } = await import('./kinds.ts');
  const View = ({ id, w, h }: { id: string; w: number; h: number }): JSX.Element => {
    drawn.push(`${id} ${Math.round(w)}x${Math.round(h)}`);
    return (
      <section className="panel">
        {useContext(FrameContext)?.tabs}
        <div className="scroll">{id}</div>
      </section>
    );
  };
  return {
    default: Object.entries(KINDS)
      .filter(([kind]) => kind !== 'strip')
      .map(([kind, one]) => ({ kind, ...one, first: undefined, view: View })),
  };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
/** Who listens to the watchlist. */
const heard: string[] = [];
const markets = ['BTC', 'ETH', 'SOL'].map((coin) =>
    partial<Market>({ id: `${coin}-PERP`, base: coin, open: true, kind: 'perp', group: 'crypto' }),
  ),
  quotes = Object.fromEntries(markets.map((m, i) => [m.id, partial<Quote>({ volume24h: String(9_000 - i) })])),
  plug = partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: 'TEST', blocked: null }),
    markets: live(markets),
    quotes: live(quotes),
    quote: () => live(partial<Quote>({})),
    positions: live([]),
    orders: live([]),
    candles: () => ({ ...live([]), older: async () => false }),
    watchlist: {
      ...live([]),
      watch: () => {
        heard.push('watchlist');
        return () => void heard.pop();
      },
      set() {},
    },
  }),
  shell = { page: 'desk', market: 'BTC-PERP', popup() {}, go() {}, tell() {} } as never;

let root: Root;
const show = (mode: 'visible' | 'hidden'): Promise<void> =>
  act(async () =>
    root.render(
      <Activity mode={mode}>
        <DeskSize.Provider value={0.8}>
          <Engine.Provider value={plug}>
            <Shell.Provider value={shell}>
              <Bench>
                <div className="summit">
                  <Desk />
                </div>
              </Bench>
            </Shell.Provider>
          </Engine.Provider>
        </DeskSize.Provider>
      </Activity>,
    ),
  );
type Size = 'clientWidth' | 'clientHeight' | 'scrollWidth' | 'scrollTop';
/** Answers what the browser would have to lay the page out for, and hears who asks. */
const asks = (of: Size, answer: () => number) =>
  vi.spyOn((of in Element.prototype ? Element : HTMLElement).prototype as HTMLElement, of, 'get').mockImplementation(answer);
const room = { w: 0, h: 0 };
beforeEach(() => {
  drawn.length = 0;
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  // What the bars of `desk.css` leave of the window: each stands on whole dots of the screen.
  const on = (v: number): number => Math.round(v * 0.8) / 0.8;
  Object.assign(room, { w: Math.round(innerWidth / 0.8 - 8), h: Math.round(innerHeight / 0.8 - on(39) - on(23)) });
  asks('clientWidth', () => room.w);
  asks('clientHeight', () => room.h);
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  way.runs = false;
  wake('');
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

// Catches: on a visit that began at the desk, every way back faded all of its boxes in once more, as if somebody had just rearranged them.
it('a desk that somebody comes back to stands, and no box of it comes in anew', async () => {
  const moves = vi.fn(() => partial<Animation>({ pause() {}, cancel() {}, playState: 'paused', effect: null }));
  Object.assign(HTMLElement.prototype, { animate: moves });
  await show('visible');
  await show('hidden');
  await show('visible');
  expect(moves).not.toHaveBeenCalled();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

// Catches: every way back into the desk took each box out of the page and put it in again, which styled all of it anew and lost how far it was scrolled.
it('finds every box in its place when the desk is opened again', async () => {
  await show('visible');
  const hosts = [...document.querySelectorAll('.box > .boxHost')];
  expect(hosts.length).toBeGreaterThan(4);
  await show('hidden');
  const moved: string[] = [],
    see = new MutationObserver((all) => {
      for (const one of all) if ((one.target as Element).matches('.box')) moved.push((one.target as HTMLElement).dataset.box!);
    });
  see.observe(document.body, { childList: true, subtree: true });
  await show('visible');
  expect(moved).toEqual([]);
  see.disconnect();
  expect([...document.querySelectorAll('.box > .boxHost')]).toEqual(hosts);
});

// Catches: behind Home every box of the desk stood empty, or on the whole dots of Home's size, so all of it was laid out on the first way there after all.
it('a desk built behind Home has what its boxes hold in them, where it will stand', async () => {
  vi.stubGlobal('CSS', { ...CSS, supports: () => true });
  await show('hidden');
  const boxes = (): string[] =>
    [...document.querySelectorAll<HTMLElement>('.box')].map(
      ({ dataset, style, children }) =>
        `${dataset.box} ${style.left} ${style.top} ${style.width} ${style.height} ${children[0]?.children.length}`,
    );
  expect(document.querySelector('.box > .boxHost')).toBeNull();
  layOutHidden(0.8);
  const ahead = boxes();
  expect(ahead.length).toBeGreaterThan(4);
  expect(document.querySelector('.box:not(:has(> .boxHost > .panel))')).toBeNull();
  zoomPage(document, 0.8);
  await show('visible');
  wake('desk');
  expect(boxes()).toEqual(ahead);
  zoomPage(document, null);
  vi.unstubAllGlobals();
});

// Catches: each box that went asked how far its lists were scrolled, so the press on Home laid out the desk that was leaving.
it('asks nothing of the lists of a desk that goes as a whole', async () => {
  await show('visible');
  const asked = asks('scrollTop', () => 0);
  await show('hidden');
  expect(asked).not.toHaveBeenCalled();
});

// Catches: a row of tabs that only came back laid out the whole page in the middle of the press.
it('measures a row of tabs that comes back only once everything is laid out', async () => {
  await show('visible');
  expect(document.querySelectorAll('.boxTabs').length).toBeGreaterThan(0);
  await show('hidden');
  const asked = asks('scrollWidth', () => 0);
  await show('visible');
  expect(asked).not.toHaveBeenCalled();
});

// Catches: "Positio…" on the Pro desk, where whole pixels said one more tab fits and it was a quarter of a pixel too wide (#23825).
it('keeps no tab that leaves the open one less than its whole name', async () => {
  const ROOM = 243.95,
    // As Chrome measured them: a hidden one takes no room.
    wide = (el: Element): number =>
      el.matches('.boxTabs')
        ? ROOM
        : (el as HTMLElement).hidden
          ? 0
          : el.matches('[data-rest]')
            ? 20.3
            : el.matches('.active')
              ? 68.4
              : 66.4;
  let told = (_: { target: Element }[]): void => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      seen = new Set<Element>();
      constructor(tell: (all: { target: Element }[]) => void) {
        const before = told;
        told = (all) => (before(all), tell([...this.seen].map((target) => ({ target }))));
      }
      observe = (el: Element) => void this.seen.add(el);
      unobserve = (el: Element) => void this.seen.delete(el);
      disconnect = () => this.seen.clear();
    },
  );
  const row = (): HTMLElement =>
    [...document.querySelectorAll<HTMLElement>('.boxTabs')].find((r) => r.querySelectorAll('[data-tab]').length > 3)!;
  await show('visible');
  const style = getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el) =>
    el.closest('.boxTabs') ? partial<CSSStyleDeclaration>({ width: `${wide(el)}px`, columnGap: '11px' }) : style(el),
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return Math.round(wide(this));
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => Math.round(ROOM));
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(() => 400);
  await act(async () => told([]));
  const shown = [...row().querySelectorAll<HTMLElement>('[data-tab], [data-rest]')].filter((el) => !el.hidden);
  expect(shown.length).toBeGreaterThan(1);
  expect(shown.reduce((sum, el) => sum + wide(el), 11 * (shown.length - 1))).toBeLessThanOrEqual(ROOM);
  vi.unstubAllGlobals();
});

// Catches: a desk built behind Home chose its size and its markets only in the press that opened it, and drew every box a second time.
it('draws no box again when a desk that was built behind Home is opened', async () => {
  await show('hidden');
  drawn.length = 0;
  await show('visible');
  expect(drawn).toEqual([]);
});

/** Which boxes that stand are still covered, and which of them show what they hold. */
const covered = (): string[] =>
    [...document.querySelectorAll<HTMLElement>('.box[data-comes]:not([hidden])')].map((el) => el.dataset.box!.replace(/\d+$/, '')),
  bare = (): string[] =>
    [...document.querySelectorAll<HTMLElement>('.box:not([data-comes], [hidden])')]
      .filter((el) => el.querySelector<HTMLElement>('.panel')?.style.display === 'none')
      .map((el) => el.dataset.box!);

// Catches: every list of the desk was connected to its prices inside the press that opened it. And a list that comes later and is uncovered too early, or never.
it('opens with the chart and the order, and every list comes covered and right after', async () => {
  wake('home');
  await show('hidden');
  leaving();
  way.runs = true;
  await show('visible');
  wake('desk');
  expect(covered()).toContain('book');
  expect(covered().filter((kind) => ['chart', 'ticket', 'strip'].includes(kind))).toEqual([]);
  expect(bare()).toEqual([]);
  // Its read starts with the press. Started with the list, its rows came long after all the others.
  expect(heard).toEqual(['watchlist']);
  await act(async () => void (await vi.waitFor(() => expect(covered()).toEqual([]))));
  expect(bare()).toEqual([]);
});

// Catches: lists that are missing for a moment where nothing moves on the way in, as for whoever asked for less movement.
it('opens whole when nothing moves on the way in', async () => {
  wake('home');
  await show('hidden');
  leaving();
  await show('visible');
  expect([covered(), bare()]).toEqual([[], []]);
});
