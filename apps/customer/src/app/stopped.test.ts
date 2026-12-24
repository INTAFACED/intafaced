// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FRONT_MEMORY } from './front';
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
  localStorage.setItem(FRONT_MEMORY, 'next');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  document.body.replaceChildren();
});
const press = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent === words)!.click();

// Catches: a missing file or a broken screen that puts the earlier app there, leaves an empty page, or loads the page for ever.
it('starts again once by itself, and then says so and keeps the new front', async () => {
  await stopped(new Error('TEST'));
  expect(reload).toHaveBeenCalledOnce();
  expect(document.getElementById('stopped')).toBeNull();
  await stopped(new Error('TEST'));
  expect(reload).toHaveBeenCalledOnce();
  expect(document.querySelector('[role=alert]')?.textContent).toContain('This page stopped');
  expect(localStorage.getItem(FRONT_MEMORY)).toBe('next');
  press('Use the earlier version');
  expect(localStorage.getItem(FRONT_MEMORY)).toBeNull();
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
