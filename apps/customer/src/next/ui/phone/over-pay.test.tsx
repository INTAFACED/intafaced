// @vitest-environment happy-dom
/** What stands at the foot of the phone never lies over a button that pays. TEST figures. */
import { readFile } from 'node:fs/promises';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Visit } from '../../base/house.ts';
import { NOT_YET, still } from '../../base/known.ts';
import { cell } from '../../live/cell.ts';
import type { Plug } from '../../plug.ts';
import { sentOf } from '../sent/sent.ts';
import Phone from './index.tsx';
import './sent.tsx';
import { BROWSER_HOOK_TIMEOUT, BROWSER_TEST_TIMEOUT, launchTestBrowser } from '../../../../tests/real-app/test-browser.mjs';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const probe = vi.hoisted(() => (name: string) => () => <div data-probe={name} />);
vi.mock('./room-markets.tsx', () => ({ MarketsRoom: probe('markets') }));
vi.mock('./room-money.tsx', () => ({ MoneyRoom: probe('money') }));
vi.mock('./room-activity.tsx', () => ({ ActivityRoom: probe('activity') }));
vi.mock('./home.tsx', () => ({ PhoneHome: probe('home') }));
vi.mock('../rooms/phone.tsx', () => ({ Rooms: () => <button className="hold-it">Hold to pay</button> }));
vi.mock('./sheet.tsx', () => ({ SheetIs: () => null }));
vi.mock('./pool.tsx', () => ({ Pool: ({ children }: { children: ReactNode }) => <div className="room">{children}</div> }));
vi.mock('./pin.tsx', () => ({ Pin: () => null }));
vi.mock('./dock.tsx', () => ({ Dock: () => null }));
// What comes in the first free moment is asked for at once.
vi.mock('../../base/way-out.ts', () => ({
  bringWayOut: (parts: readonly (() => Promise<unknown>)[]) => (void Promise.allSettled(parts.map((part) => part())), () => undefined),
}));
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {} };
    open() {}
    close() {}
  },
}));

const partial = <T,>(some: Partial<T>): T => some as T;
let box: HTMLDivElement, root: Root, plug: Plug;
// A start that hangs is given up after 25 s and tried again: both tries fit here, never in a test of 30 s.
let chrome: Awaited<ReturnType<typeof launchTestBrowser>>;
beforeAll(async () => {
  chrome = await launchTestBrowser();
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => {
  await chrome?.browser?.close();
});
beforeEach(() => {
  history.replaceState(null, '', '/home');
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  // They have sent ten orders by hand, so one-click trading is due to be offered.
  const shelves = new Map<string, unknown>([['desk:by-hand', { sent: 10 }]]);
  plug = partial<Plug>({
    mode: 'test',
    noticeScope: still({ is: 'known', value: 'TEST one', at: 0 }),
    who: still({ is: 'known', value: { as: 'person', name: 'TEST', blocked: null }, at: 0 }),
    markets: NOT_YET,
    holdings: NOT_YET,
    account: NOT_YET,
    kept: (<T,>(name: string, first: T) => {
      const one = cell<T>({ is: 'known', value: (shelves.get(name) as T | undefined) ?? first, at: 0 });
      return { read: one.read, watch: one.watch, set: (value: T) => one.set({ is: 'known', value, at: 0 }) };
    }) as Plug['kept'],
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.restoreAllMocks();
});
const open = async (at: Visit) => {
  await act(async () => root.render(<Phone plug={plug} at={at} />));
  await act(async () => vi.dynamicImportSettled());
};
const wrong = () =>
  act(async () =>
    sentOf(plug).add({ id: 'TEST late', scope: 'TEST one', heard: Date.now(), words: 'Not sent. The price moved.', bad: true }),
  );

// Catches: "One-click trading · Turn on" over "Hold to pay" of an invoice, where a thumb that means the payment switches it on.
it('offers one-click trading on Home and Markets, and never where somebody pays or looks at their money', async () => {
  const offered: string[] = [];
  for (const at of [
    { room: 'home' },
    { room: 'markets' },
    { room: 'money' },
    { room: 'activity' },
    { room: 'more', part: 'pay/invoice/new' },
  ] as Visit[]) {
    await open(at);
    if (box.textContent!.includes('One-click trading')) offered.push(at.room);
    await act(async () => root.unmount());
    root = createRoot(box);
    history.replaceState(null, '', '/home');
  }
  expect(offered).toEqual(['home', 'markets']);
});

// Catches: an order that went wrong, told over the button that pays, or not told at all there.
it('tells on a page that pays what went wrong under it, and brings up a hold that the row cut off', async () => {
  await open({ room: 'more', part: 'pay/invoice/new' });
  const room = box.querySelector<HTMLElement>('.room')!,
    hold = box.querySelector<HTMLElement>('.hold-it')!;
  // The page ends 60 higher once the row stands under it, and the hold reached down to where it ended before.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60);
  vi.spyOn(room, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 740));
  vi.spyOn(hold, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 750, 350, 46));
  // A finger is on the glass: nothing moves under it.
  window.dispatchEvent(new Event('pointerdown'));
  await wrong();
  const row = box.querySelector<HTMLElement>('.p-after')!;
  expect(row.textContent).toContain('Not sent. The price moved.');
  expect(room.scrollTop).toBe(0);
  window.dispatchEvent(new Event('pointerup'));
  await vi.waitFor(() => expect(room.scrollTop).toBe(64));
});

// Catches: a row about an order over "Hold to pay", on a page whose button stands where the row does. In the browser itself, at the size of a phone.
it(
  'lies over no part of a page without a dock, and its last button can be scrolled whole into view',
  async (ctx) => {
    if (!chrome.browser) return ctx.skip(chrome.why);
    const css = (await Promise.all(['phone.css', 'sent.css'].map((file) => readFile(`${import.meta.dirname}/${file}`, 'utf8')))).join('\n'),
      page = await chrome.browser.newPage({ viewport: { width: 390, height: 844 } });
    await open({ room: 'more', part: 'pay/invoice/new' });
    await wrong();
    const scene = box.querySelector('.scene')!.cloneNode(true) as HTMLElement;
    scene.querySelector('.room')!.innerHTML =
      '<div class="page"><div style="height:2000px"></div><button class="hold-it">Hold to pay</button></div>';
    await page.setContent(
      `<!doctype html><html data-phone><style>*{box-sizing:border-box;margin:0}${css}</style><body><div class="ph" style="position:fixed;inset:0">${scene.outerHTML}</div></body></html>`,
    );
    const seen = await page.evaluate(() => {
      const at = (what: string) => document.querySelector(what)!.getBoundingClientRect(),
        room = document.querySelector('.room')!,
        row = at('.p-after'),
        over = at('.room').bottom - row.top;
      room.scrollTop = room.scrollHeight;
      const hold = at('.hold-it'),
        hit = (y: number) => !!document.elementFromPoint(hold.left + hold.width / 2, y)?.closest('.hold-it');
      return { over, row: row.height > 40 && row.bottom <= innerHeight, whole: hit(hold.top + 2) && hit(hold.bottom - 2) };
    });
    expect(seen).toEqual({ over: 0, row: true, whole: true });
  },
  BROWSER_TEST_TIMEOUT,
);
