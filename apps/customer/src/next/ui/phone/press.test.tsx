// @vitest-environment happy-dom
import { act, useContext, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import type { Draft, Plug } from '../../plug.ts';
import { tellPressed } from '../columns/landed.ts';
import Phone from './index.tsx';
import { Opens, type Open } from './opens.ts';
import type { Sheet } from './sheet.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
let opens: Open;
vi.mock('./home.tsx', () => ({
  PhoneHome: () => {
    const open = useContext(Opens);
    opens = open;
    return (
      <>
        <button onClick={() => open({ k: 'swap', id: 'BTC', way: 'buy' })}>Buy</button>
        <button onClick={() => open({ k: 'trade', id: 'BTC', market: 'perp:BTC', side: 'long' })}>Long</button>
      </>
    );
  },
}));
vi.mock('./sheet.tsx', () => ({ SheetIs: ({ sheet }: { sheet: Sheet }) => <div data-sheet={sheet.page.k} data-out={sheet.out} /> }));
vi.mock('./pool.tsx', () => ({ Pool: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('./pin.tsx', () => ({ Pin: () => null }));
vi.mock('./dock.tsx', () => ({ Dock: () => null }));
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {} };
    open() {}
    close() {}
  },
}));

let box: HTMLDivElement, root: Root, phone: JSX.Element;
beforeEach(async () => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/home');
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  const { sheetsHere } = await import('./index.tsx');
  await sheetsHere();
  const who = still({ is: 'known', value: { as: 'visitor', name: null, blocked: null }, at: 0 } as const),
    plug: Partial<Plug> = { mode: 'test', who, markets: NOT_YET, holdings: NOT_YET, account: NOT_YET };
  phone = <Phone plug={plug as Plug} />;
  await act(async () => root.render(phone));
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const button = (name: string) => [...box.querySelectorAll('button')].find((x) => x.textContent === name)!;
const sheets = () => [...box.querySelectorAll<HTMLElement>('[data-sheet]')].map((x) => x.dataset['sheet']);
/** A finger comes down, leaves again, and its click follows. */
const taps = (el: HTMLElement) =>
  act(async () => {
    for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch' }));
    el.click();
  });
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

// Catches: on a cheap phone Buy, Long and Close showed nothing for up to a third of a second, because the whole sheet was drawn before the first picture (#19728).
it('lights a press at once, and opens one sheet for two quick ones', async () => {
  await taps(button('Buy'));
  expect(sheets()).toEqual([]);
  expect(button('Buy').dataset).toHaveProperty('down');

  await taps(button('Long'));
  expect(sheets()).toEqual([]);

  await later(200);
  expect(sheets()).toEqual(['swap']);
  expect(button('Buy').dataset).not.toHaveProperty('down');
  expect(button('Long').dataset).not.toHaveProperty('down');
});

// Catches: a page that draws no pictures, as one that is put away, would keep somebody's sheet waiting for good.
it('opens the sheet also where no picture comes', async () => {
  vi.stubGlobal('requestAnimationFrame', () => 0);
  try {
    await taps(button('Buy'));
    await later(150);
    expect(sheets()).toEqual(['swap']);
  } finally {
    vi.unstubAllGlobals();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  }
});

// Catches: a key or a screen reader lights nothing, so waiting for a picture would only make it later.
it('opens at once for a press that no finger made', async () => {
  await act(async () => button('Buy').click());
  expect(sheets()).toEqual(['swap']);
});

// Catches: a reload right as the answer comes, while the browser still goes back over the form, that says nothing about the trade (#21533).
it('lands on the trade also when the page is loaded again in the moment of its answer', async () => {
  const market = 'BTC-PERP',
    draft: Draft = {
      do: 'open',
      market,
      side: 'long',
      kind: 'market',
      size: { in: 'base', amount: '0.01' },
      stop: '57000',
      target: '63000',
    },
    opened = (page: Parameters<Open>[0], at: number) => act(async () => opens(page, at));
  await opened({ k: 'coin', id: 'BTC' }, -1);
  await opened({ k: 'trade', id: 'BTC', market, side: 'long' }, 0);
  await opened({ k: 'sure', draft }, 1);
  // The browser goes back a moment later than it is asked to.
  const back = vi.spyOn(history, 'go').mockImplementation(() => undefined);
  tellPressed(draft);
  await act(async () => {
    tellPressed(null);
    opens({ k: 'done', draft, out: { result: 'unanswered', words: '' }, words: '' }, 2);
  });
  expect(back).toHaveBeenCalledWith(-1);
  await act(async () => root.unmount());
  root = createRoot(box);
  await act(async () => root.render(phone));
  expect(sheets()).toEqual(['deal']);
});
