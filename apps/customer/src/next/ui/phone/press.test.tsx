// @vitest-environment happy-dom
import { act, useContext, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import Phone from './index.tsx';
import { Opens } from './opens.ts';
import type { Sheet } from './sheet.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const seen = vi.hoisted(() => ({ home: 0 }));
vi.mock('./home.tsx', () => ({
  PhoneHome: () => {
    const open = useContext(Opens);
    seen.home++;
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

let box: HTMLDivElement, root: Root;
beforeEach(async () => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/home');
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  const { sheetsHere } = await import('./index.tsx');
  await sheetsHere();
  const who = still({ is: 'known', value: { as: 'visitor', name: null, blocked: null }, at: 0 } as const),
    plug: Partial<Plug> = { mode: 'test', who, markets: NOT_YET, holdings: NOT_YET, account: NOT_YET };
  await act(async () => root.render(<Phone plug={plug as Plug} />));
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
it('lights a press at once, opens one sheet for two quick ones, and draws no room again for it', async () => {
  const drawn = seen.home;
  await taps(button('Buy'));
  expect(sheets()).toEqual([]);
  expect(button('Buy').dataset).toHaveProperty('down');

  await taps(button('Long'));
  expect(sheets()).toEqual([]);

  await later(200);
  expect(sheets()).toEqual(['swap']);
  expect(button('Buy').dataset).not.toHaveProperty('down');
  expect(button('Long').dataset).not.toHaveProperty('down');
  expect(seen.home).toBe(drawn);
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
