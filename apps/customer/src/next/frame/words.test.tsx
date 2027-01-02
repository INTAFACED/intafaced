// @vitest-environment happy-dom
/** The frame and the desk, both drawn for real: whatever the frame says, the desk says in the same element, so the desk's sheet puts both on one place. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug } from '../plug';
import { FIRST_DESK } from '../base/around-desk';
import { FRAME } from '../base/first-picture';
import { sizeAhead } from '../base/size';
import Desktop from '../ui/desk';
import first from './first';
import dress from './index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value?: T): Live<T> & { set(): void } => {
  const known: Known<T> = value === undefined ? { is: 'loading' } : { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {}, set: () => {} };
};
const market = (base: string): Market =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    name: base,
    kind: 'perp',
    open: true,
    group: 'crypto',
    quote: 'USDC',
    priceStep: () => '1',
    sizeStep: '0.0001',
    maxLeverage: 50,
  });
/** Whatever else the desk asks for hasn't answered yet. */
const plug = new Proxy(
  partial<Plug>({
    mode: 'test',
    who: live({ as: 'visitor', name: null }) as never,
    markets: live([market('BTC'), market('ETH'), market('SOL')]),
    quotes: live({}) as never,
    positions: live([]),
    orders: live([]),
    holds: live([]) as never,
    dangers: live([]),
    watchlist: live(['BTC-PERP']) as never,
    kept: (<T,>(_: string, first: T) => live(first)) as never,
    daily: { lists: live([]), alerts: live({ list: [] }) } as never,
    preview: () => ({ problems: [] }) as never,
    whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }) as never,
  }),
  {
    get: (all, name) =>
      name in all
        ? all[name as keyof Plug]
        : /^(account|fills|holdings|trades|activity|events)$/.test(String(name))
          ? live()
          : /^(quote|book|prints|candles|worth|change)$/.test(String(name))
            ? () => live()
            : undefined,
  },
);

/** Every word and every icon in it, each with the elements it stands in. */
function said(root: ParentNode): Map<string, string> {
  const all = new Map<string, string>(),
    way = (el: Element | null): string => {
      const names: string[] = [];
      for (let at = el; at && !at.matches('.boxHost, .topbar, .foot'); at = at.parentElement)
        names.unshift([at.localName, ...[...at.classList].sort()].join('.'));
      return names.join(' > ');
    };
  for (const part of root.querySelectorAll('.topbar, .foot, .box:not([hidden])')) {
    const name = part.getAttribute('data-box') ?? part.className.split(' ')[0]!;
    const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      if (n.nodeValue!.trim()) all.set(`${name}: ${n.nodeValue!.trim()} in ${way(n.parentElement)}`, name);
    for (const path of part.querySelectorAll('path'))
      all.set(`${name}: icon ${path.getAttribute('d')} in ${way(path.closest('svg'))}`, name);
  }
  return all;
}

let root: Root;
beforeEach(() => {
  const pen: unknown = new Proxy(() => pen, { get: (_, what) => (what === 'width' ? 8 : what === Symbol.toPrimitive ? () => 0 : pen) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  for (const [name, size] of [
    ['clientWidth', 1821],
    ['clientHeight', 807],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => size });
  Object.assign(document, { fonts: { add: vi.fn(), ready: Promise.resolve() } });
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div><div id="beside"></div>';
  root = createRoot(document.getElementById('beside')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.getElementById(FRAME)?.remove();
  vi.restoreAllMocks();
});

// Catches: a word that jumps, changes or goes when the desk comes, because somebody wrote another one or put it into another element there.
it('says nothing that the desk does not say in the same element', async () => {
  sizeAhead('desk');
  await act(async () => root.render(<Desktop plug={plug} version={1} bolder at={{ room: 'desk' }} leave={() => {}} />));
  const asked: { tell?: (userId: string | null) => void } = {};
  first({ sheets: [], asked });
  dress(window.__ifcFrame!);
  asked.tell!(null);
  const shade = document.getElementById(FRAME)!.shadowRoot!;
  await vi.waitFor(() => expect(shade.querySelector('.search')).not.toBeNull(), 10_000);
  const ours = said(shade);
  await vi.waitFor(async () => {
    await act(async () => {});
    const real = said(document.getElementById('beside')!);
    // The foot says what the page is doing, and that is another thing before the desk is here.
    expect([...ours.keys()].filter((one) => !real.has(one) && !one.includes('Opening the desk…'))).toEqual([]);
  }, 10_000);
  expect(new Set(ours.values())).toEqual(
    new Set(['topbar', 'foot', 'account1', 'watchlist1', 'strip1', 'chart1', 'book1', 'positions1', 'ticket1']),
  );
  expect(ours.size).toBeGreaterThan(50);
});

// Catches: somebody new on an ultrawide who stands in front of another desk than Pro, whichever way they came.
it.each([
  ['a link to a market', 5120, 1440, null, 'pro'],
  ['a link to a market', 3440, 1440, null, 'pro'],
  ['Skip', 5120, 1440, FIRST_DESK, 'pro'],
  ['Skip', 3440, 1440, FIRST_DESK, 'pro'],
  ['a link to a market', 1710, 980, null, 'open'],
  ['Skip', 1710, 980, FIRST_DESK, 'first'],
])('opens by %s at %i × %i on the right desk', async (_, w, h, kept, desk) => {
  vi.stubGlobal('innerWidth', w);
  vi.stubGlobal('innerHeight', h);
  // The desk without its edges and its two bars.
  for (const [name, size] of [
    ['clientWidth', w - 8],
    ['clientHeight', h - 62],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => size });
  const theirs = new Proxy(plug, {
    get: (all, name) =>
      name === 'kept' ? <T,>(of: string, none: T) => live(of === 'desk:boxes' ? (kept as T) : none) : all[name as keyof Plug],
  });
  await act(async () =>
    root.render(<Desktop plug={theirs} version={1} bolder at={{ room: 'desk', market: 'ETH-PERP' }} leave={() => {}} />),
  );
  const stand = [...document.querySelectorAll<HTMLElement>('#beside .box:not([hidden])')].map((one) => one.dataset['box']);
  const has = (...all: string[]) => all.every((one) => stand.includes(one));
  expect({
    pro: has('scanner1', 'exposure1', 'chart3'),
    first: has('chart2') && !has('watchlist1'),
    open: has('chart2', 'watchlist1') && !has('scanner1'),
  }).toEqual({
    pro: desk === 'pro',
    first: desk === 'first',
    open: desk === 'open',
  });
  vi.unstubAllGlobals();
});
