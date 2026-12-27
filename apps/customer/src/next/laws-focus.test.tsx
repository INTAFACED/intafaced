// @vitest-environment happy-dom
/** Whoever works without a mouse is, after a page over the room closed, where they were: on the button that opened it. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from './base/known.ts';
import type { Plug, Preview } from './plug.ts';
import type { MarketsPart, Swap } from './plug/markets.ts';
import type { Money, MoneyPreview } from './plug/money.ts';
import type { Page } from './ui/columns/trail.ts';
import { useOpen } from './ui/columns/kit.tsx';
import { useOpens } from './ui/phone/opens.ts';
import Glass from './ui/glass/index.tsx';
import Phone from './ui/phone/index.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PAGES = vi.hoisted((): Page[] => [
  { k: 'coin', id: 'BTC' },
  { k: 'worth' },
  { k: 'next' },
  { k: 'markets', buy: true },
  { k: 'swap', id: 'BTC', way: 'buy' },
  { k: 'shift', from: 'wallet', to: 'trading' },
  { k: 'add' },
]);
// What stands on a page is no matter here, only the page itself.
vi.mock('./ui/glass/home.tsx', () => ({
  GlassHome: () => {
    const open = useOpen();
    return PAGES.map((p) => (
      <button key={p.k} data-opens={p.k} onClick={() => open('', p)}>
        {p.k}
      </button>
    ));
  },
}));
vi.mock('./ui/phone/home.tsx', () => ({
  PhoneHome: () => {
    const open = useOpens();
    return PAGES.map((p) => (
      <button key={p.k} data-opens={p.k} onClick={() => open(p)}>
        {p.k}
      </button>
    ));
  },
}));

const partial = <T,>(some: Partial<T>): T => some as T;
/** Nothing has been read yet, so every page stands there and waits. */
const plug = partial<Plug>({
  mode: 'test',
  who: still({ is: 'known', value: { as: 'person', name: null, blocked: null }, at: 0 } as const),
  daily: partial<MarketsPart>({
    assets: NOT_YET,
    alerts: partial<MarketsPart['alerts']>(NOT_YET),
    asset: () => NOT_YET,
    swap: () => partial<Swap>({ problems: [] }),
  }),
  ...Object.fromEntries(
    ['account', 'holdings', 'markets', 'positions', 'orders', 'quotes', 'holds', 'trades', 'fills', 'events', 'dangers', 'watchlist'].map(
      (k) => [k, NOT_YET],
    ),
  ),
  ...Object.fromEntries(['quote', 'candles', 'book', 'worth', 'change'].map((k) => [k, () => NOT_YET])),
  preview: () => partial<Preview>({ problems: [] }),
  money: partial<Money>({
    ...Object.fromEntries(['places', 'gaps', 'ways', 'moves', 'statements'].map((k) => [k, NOT_YET])),
    ...Object.fromEntries(['activity', 'move'].map((k) => [k, () => NOT_YET])),
    preview: () => partial<MoneyPreview>({ problems: [] }),
  }),
});
/** The browser's own way back, which answers a moment later. */
function wayBack(): void {
  const steps: unknown[] = [null];
  let at = 0;
  const go = (by = 0): void =>
    void setTimeout(() => {
      at = Math.max(0, Math.min(steps.length - 1, at + by));
      dispatchEvent(new PopStateEvent('popstate', { state: steps[at] }));
    }, 0);
  vi.spyOn(history, 'state', 'get').mockImplementation(() => steps[at]);
  vi.spyOn(history, 'pushState').mockImplementation((state) => void steps.splice(++at, Infinity, structuredClone(state)));
  vi.spyOn(history, 'replaceState').mockImplementation((state) => void (steps[at] = structuredClone(state)));
  vi.spyOn(history, 'go').mockImplementation(go);
  vi.spyOn(history, 'back').mockImplementation(() => go(-1));
}
const settle = async (): Promise<void> => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
  // The files of the first page come outside of the clock, and it waits for them in a page of its own.
  await act(() => vi.dynamicImportSettled());
  await act(async () => void (await vi.advanceTimersByTimeAsync(900)));
};
const lies = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('.stage[role=dialog],.sh.on')].at(-1);
const press = async (b: HTMLElement): Promise<void> => {
  b.focus();
  await act(async () => b.click());
  await settle();
};
const WAYS_OUT: Record<string, () => unknown> = {
  cross: () => lies()!.querySelector<HTMLElement>('.x,.sh-x')!.click(),
  Escape: () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
  Back: () => history.back(),
};

let box: HTMLElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  wayBack();
  // A flight ends a moment later, as in a browser.
  HTMLElement.prototype.animate = () => {
    const run = { finished: Promise.resolve(), onfinish: null as null | (() => void), cancel() {}, finish() {}, play() {}, pause() {} };
    setTimeout(() => run.onfinish?.(), 0);
    return run as never;
  };
  // Letters and pictures, which happy-dom doesn't have.
  const pen: unknown = new Proxy(() => undefined, { get: (_, k) => (k === 'width' ? 1 : pen), apply: () => pen, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) => (kind === '2d' ? pen : null)) as never);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [], ready: Promise.resolve() } });
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  Reflect.deleteProperty(document, 'fonts');
});

// Catches: "Add money" open over the room with the focus on nothing, because the amount that had it went with the form before (#19558).
// Catches: Tab begins at the top of the page again, and a screen reader loses its place, after a page over the room closed (#19445).
it.each([
  ['Mac', () => <Glass plug={plug} at={{ room: 'home' }} />],
  ['phone', () => <Phone plug={plug} at={{ room: 'home' }} />],
] as [string, () => JSX.Element][])(
  '%s: what opens over a page gives the focus back with its cross, Escape and Back',
  async (_name, draw) => {
    await act(async () => root.render(draw()));
    const wrong: string[] = [];
    for (const { k } of PAGES)
      for (const [how, close] of Object.entries(WAYS_OUT)) {
        const b = box.querySelector<HTMLElement>(`[data-opens="${k}"]`)!;
        await press(b);
        const page = lies();
        expect(page?.contains(document.activeElement), `the focus is on “${k}” while it is open`).toBe(true);
        await act(async () => void close());
        await settle();
        if (lies()) wrong.push(`${how} keeps “${k}”`);
        else if (document.activeElement !== b) wrong.push(`${how} on “${k}” leaves the focus on ${document.activeElement?.tagName}`);
      }
    expect(wrong).toEqual([]);
  },
);
// Catches: the button that leads from one page to the next goes with its own page, and the focus with it.
it('Mac: a page that takes the place of another one keeps the focus, and closing it leads back to the room', async () => {
  await act(async () => root.render(<Glass plug={plug} at={{ room: 'home' }} />));
  const b = box.querySelector<HTMLElement>('[data-opens="swap"]')!;
  await press(b);
  await press(lies()!.querySelector<HTMLElement>('.back-to')!);
  expect(lies()!.querySelector('.back-to')).toBeNull();
  expect(lies()!.contains(document.activeElement)).toBe(true);
  await act(async () => void WAYS_OUT['cross']!());
  await settle();
  expect(document.activeElement).toBe(b);
});
// Catches: the same where the sheet stood open already and the line at the top leads from one form to "Add money" (#19558).
it('Mac: “Add money” in the place of another form in the sheet keeps the focus', async () => {
  await act(async () => root.render(<Glass plug={plug} at={{ room: 'home' }} />));
  await press(box.querySelector<HTMLElement>('[data-opens="shift"]')!);
  const add = box.querySelector<HTMLElement>('[data-opens="add"]')!;
  await act(async () => add.click());
  await settle();
  expect(lies()!.querySelector('.m-amount input')).toBeNull();
  expect(lies()!.contains(document.activeElement)).toBe(true);
});
