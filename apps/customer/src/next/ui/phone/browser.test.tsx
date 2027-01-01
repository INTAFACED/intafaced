// @vitest-environment happy-dom
/** Safari moves the page while typing and can draw Back itself. Exercise both through the browser events the phone listens for. */
import { act, useContext } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET } from '../../base/known.ts';
import { manual } from '../../base/manual.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs } from '../columns/kit.tsx';
import Phone from './index.tsx';
import { useOpens, type Open } from './opens.ts';
// The page fetches its sheets only when it is asked: here at the start, beside everything else, and not in the middle of a test.
import './sheet.tsx';

// opens.ts listens on this object from the first visit, before any field is focused.
const viewport = vi.hoisted(() => {
  const view = Object.assign(new EventTarget(), { height: 695, scale: 1, offsetTop: 0 });
  vi.stubGlobal('visualViewport', view);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  return view;
});

// Leave the Home chart and market data out. The browser steps, the two sheets and the Buy form are real.
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {} };
    open() {}
    close() {}
  },
}));
vi.mock('./pool.tsx', async (load) => ({ ...(await load<typeof import('./pool.tsx')>()), Pool: () => null }));
vi.mock('./pin.tsx', () => ({ Pin: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));
vi.mock('./dock.tsx', () => ({
  Dock: ({ open }: { open: Open }) => <button onClick={() => open({ k: 'coin', id: 'SOL' })}>SOL</button>,
}));
vi.mock('./coin.tsx', () => ({
  CoinSlim: () => null,
  PhoneCoin({ id, at }: { id: string; at: number }) {
    const open = useOpens(),
      { leave } = useContext(HouseIs);
    return (
      <>
        <button onClick={() => open({ k: 'swap', id, way: 'buy', at: '55' }, at)}>Buy</button>
        <button onClick={() => leave?.({ room: 'activity' })}>See it in Activity</button>
      </>
    );
  },
}));

let box: HTMLDivElement, root: Root, home: unknown, coin: unknown;
const button = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name)!;
const page = (name: string) => box.querySelector<HTMLElement>(`[data-page="${name}"]`)!;

beforeEach(async () => {
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  const plug: Partial<Plug> = { mode: 'test', who: NOT_YET, markets: NOT_YET, holdings: NOT_YET, account: NOT_YET };
  act(() => root.render(<Phone plug={plug as Plug} />));
  home = history.state;
  act(() => button('SOL').click());
  await act(async () => vi.dynamicImportSettled());
  coin = history.state;
  act(() => button('Buy').click());
  expect(page('swap').querySelector('input')).not.toBeNull();
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  viewport.height = 695;
  history.replaceState(null, '');
  vi.restoreAllMocks();
  vi.useRealTimers();
});
afterAll(() => vi.unstubAllGlobals());

// Catches: Safari's own Back leaves the previous page shrunken (#17364). A touch at the edge alone never tells the app which step Safari restored.
it('returns to the same coin, then to a usable Home, with no second closing animation', () => {
  const scene = box.querySelector<HTMLElement>('.scene')!,
    below = page('coin'),
    swipe = (state: unknown) => {
      const event = new PopStateEvent('popstate', { state });
      Object.defineProperty(event, 'hasUAVisualTransition', { value: true });
      history.replaceState(state, '');
      act(() => void window.dispatchEvent(event));
    };
  expect(history.state).toMatchObject({ phone: 2 });
  expect(below.style.getPropertyValue('scale')).not.toBe('');
  swipe(coin);
  expect(page('swap')).toBeNull();
  expect(page('coin')).toBe(below);
  expect(below.style.getPropertyValue('scale')).toBe('');
  expect(below.style.getPropertyValue('translate')).toBe('');
  expect(scene.hasAttribute('data-shut')).toBe(true);
  expect(scene.style.getPropertyValue('scale')).not.toBe('');
  swipe(home);
  expect(box.querySelector('[role="dialog"]')).toBeNull();
  expect(scene.hasAttribute('data-shut')).toBe(false);
  expect(scene.style.getPropertyValue('scale')).toBe('');
});

// Catches: the top of Buy going offscreen while editing a price (#17792, #17765). Pure measurements never see a focus, a pan, or a lingering inset.
it('keeps the edited price above the keyboard as Safari pans the full page, then releases the form on blur', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const frame = () => act(() => void vi.advanceTimersByTime(32)),
    sheet = page('swap'),
    body = sheet.querySelector<HTMLElement>('.sh-body')!,
    field = sheet.querySelector<HTMLInputElement>('[aria-label="Limit price, a price"]')!;
  window.dispatchEvent(new Event('resize'));
  frame();
  // Mobile Safari on iOS 26 reported a 358px window over a 695px page. Its own upper edge moved before offsetTop caught up.
  const ruler = document.querySelector<HTMLElement>('html > i')!;
  Object.defineProperty(ruler, 'offsetHeight', { value: 695, configurable: true });
  const edge = vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -120, 393, 695));
  vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 18, 380, 320));
  vi.spyOn(field.closest('label')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 320, 360, 40));
  vi.stubGlobal('innerHeight', 358);
  viewport.height = 358;
  act(() => field.focus());
  frame();
  expect(sheet.style.bottom).toBe('223px');
  expect(body.scrollTop).toBeGreaterThanOrEqual(22);
  // The name has just scrolled out. Its replacement still needs to identify the coin above the edited price.
  act(() => void body.dispatchEvent(new Event('scroll')));
  expect(sheet.querySelector('.sh-slim[aria-hidden="false"]')?.textContent).toContain('SOL');
  edge.mockReturnValue(new DOMRect(0, -337, 393, 695));
  viewport.dispatchEvent(new Event('scroll'));
  frame();
  expect(sheet.style.bottom).toBe('6px');
  expect(sheet.style.maxHeight).not.toBe('');
  expect(field.value).toBe('55');
  act(() => field.blur());
  viewport.height = 671;
  viewport.dispatchEvent(new Event('resize'));
  frame();
  expect(sheet.style.bottom).toBe('');
  expect(sheet.style.maxHeight).toBe('');
  act(() => void vi.advanceTimersByTime(750));
});

// Catches: a press on a frozen account that leads to another room of the phone, where only the address changed and the sheet stayed over everything (1 Jan 2027).
it('goes to another of its rooms from a sheet, and no sheet stays over it', async () => {
  await act(async () => button('See it in Activity').click());
  // One step for the room, and none any more for the two sheets that lay over Home.
  expect(history.state).toMatchObject({ phone: 1, room: 'activity', over: null });
});

// Catches: every place at the exchange taken, and the one button offered, "See who may act for you", that changes the address bar and nothing else.
it('is led to who may act for them by a button of the order, over whatever lies open', async () => {
  await act(async () => manual.way()!({ room: 'account', part: 'keys' }));
  expect(history.state).toMatchObject({ over: { k: 'account', act: { do: 'keys' } } });
});
