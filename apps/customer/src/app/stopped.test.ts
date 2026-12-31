// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stopped } from './stopped';

const reload = vi.fn();
let up = true;
beforeEach(() => {
  up = true;
  vi.stubGlobal('location', { pathname: '/trade/futures', reload });
  vi.stubGlobal('reportError', vi.fn());
  vi.stubGlobal('fetch', async () => {
    if (!up) throw new TypeError('TEST: no line');
    return new Response('');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  document.body.replaceChildren();
});
const press = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent === words)!.click();

// Catches: a missing file or a broken screen that leaves an empty page, or loads the page for ever.
it('starts again once by itself, and then says so and waits for a press', async () => {
  await stopped(new Error('TEST'));
  expect(reload).toHaveBeenCalledOnce();
  expect(document.getElementById('stopped')).toBeNull();
  await stopped(new Error('TEST'));
  expect(reload).toHaveBeenCalledOnce();
  expect(document.querySelector('[role=alert]')?.textContent).toContain('This page stopped');
  press('Try again');
  expect(reload).toHaveBeenCalledTimes(2);
});

// Catches: a press on another room without a line that throws away the page somebody is on, or answers nothing.
it('leaves the page that stands while the server is silent, and goes on when asked', async () => {
  up = false;
  const step = vi.fn();
  await stopped(new Error('TEST'), step);
  expect(reload).not.toHaveBeenCalled();
  press('Stay here');
  expect(document.getElementById('stopped')).toBeNull();
  expect(step).not.toHaveBeenCalled();
  await stopped(new Error('TEST'), step);
  press('Try again');
  expect(step).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
});

// Catches: "You are offline" that stays there after the line has come back, until somebody finds the button.
it('opens by itself when the line comes back, unless they chose to stay', async () => {
  up = false;
  const line = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const step = vi.fn();
  await stopped(new Error('TEST'), step);
  expect(document.querySelector('[role=alert]')?.textContent).toContain('You are offline');
  press('Stay here');
  dispatchEvent(new Event('online'));
  expect(reload).not.toHaveBeenCalled();
  await stopped(new Error('TEST'), step);
  dispatchEvent(new Event('online'));
  expect(step).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
  line.mockRestore();
});
