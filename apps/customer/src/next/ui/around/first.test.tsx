// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { around } from '../../base/around.ts';
import { isSearchKey, listenForSearch } from '../../base/desk-entry.ts';
import first, { largest } from './first.ts';
import { asksFor } from './held.ts';
import Around, { large } from './index.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
let root: Root | null = null;
const ahead = () => document.getElementById('around-ahead');
const stands = async () => {
  const at = document.body.appendChild(document.createElement('div'));
  around.show();
  root = createRoot(at);
  await act(async () => root!.render(<Around />));
};
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // happy-dom's own `cancel` leaves an error behind; a browser's doesn't.
  Element.prototype.animate = () => partial<Animation>({ pause: () => undefined, cancel: () => undefined, finish: () => undefined });
  vi.stubGlobal('fetch', () => Promise.reject(new Error('No line here')));
  // No film plays here.
  HTMLMediaElement.prototype.canPlayType = () => '';
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  around.over();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  delete window.__ifcAroundTaken;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: a first picture that isn't the one the window begins with, so that the welcome jumps as soon as the app is here.
it('is the very picture that the window begins with', async () => {
  await first();
  const drawn = ahead()!.querySelector('.ar-window')!;
  expect([...drawn.children].map((one) => one.className)).toEqual(['pane', 'edge', 'edge wide', 'rim', 'ar-inside']);
  const told = (from: Element) =>
    [...from.children].map((one) => [one.tagName, one.textContent, Object.fromEntries([...one.attributes].map((a) => [a.name, a.value]))]);
  const before = told(ahead()!.querySelector('.ar-hello')!);
  await stands();
  expect(ahead()).toBeNull();
  expect(told(document.querySelector('.ar-hello')!)).toEqual(before);
  expect(document.querySelector('.ar')!.classList).not.toContain('comes');
});

it.each([
  [1440, 900, 2],
  [1710, 980, 2],
  [1280, 720, 1],
  [5120, 1440, 1],
])('has the window’s size at %i × %i, %i dots a point', (w, h, dots) => {
  vi.stubGlobal('innerWidth', w);
  vi.stubGlobal('innerHeight', h);
  vi.stubGlobal('devicePixelRatio', dots);
  expect(largest()).toBeCloseTo(large(), 9);
});

// Catches: a small desk screenshot being decoded and stretched across the ultrawide before Welcome can appear.
it('opens the wide welcome without a desk bitmap and keeps the early press', async () => {
  vi.stubGlobal('innerWidth', 5120);
  vi.stubGlobal('innerHeight', 1290);
  const image = vi.fn();
  vi.stubGlobal('Image', image);
  await first();
  expect(image).not.toHaveBeenCalled();
  ahead()!.querySelector<HTMLButtonElement>('.ar-button')!.click();
  await stands();
  expect(document.querySelector('.ar-hello.on')).toBeNull();
  expect(document.querySelector('.en-ground')).toBeNull();
});

// Catches: a press on the welcome before the app is here that goes lost.
it.each([
  ['Watch the tour', 'Set up your trading desk'],
  ['', 'Welcome to INTAFACED'],
])('“%s” pressed before the app is here counts once it is', async (press, then) => {
  await first();
  for (const one of ahead()!.querySelectorAll('button')) if (one.textContent === press) one.click();
  await stands();
  const now = [...document.querySelectorAll('.ar h1')].filter((one) => !one.closest('[inert]'));
  expect(now.map((one) => one.textContent)).toEqual([then]);
});

// Catches: Ctrl K before the app is here that goes to the browser, and the words after it that nobody hears.
it('takes along what was typed after Ctrl K before the app is here', async () => {
  await first();
  const e = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
  const held = document.activeElement as HTMLInputElement;
  expect(ahead()!.contains(held)).toBe(true);
  held.value = '10 charts';
  await stands();
  const now = document.activeElement as HTMLInputElement;
  expect([now.className, now.value, now.selectionStart]).toEqual(['ar-held', '10 charts', 9]);
  expect(now.closest('.ar')).not.toBeNull();
});
/** The desk, whose own button opens its search. */
const deskStands = () => {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div class="summit"><div class="topbar"><button class="search" data-goes="search"></button></div><div class="box"></div></div>',
  );
  const desk = document.querySelector('.summit')!;
  desk.getClientRects = () => partial<DOMRectList>({ length: 1 });
  desk.querySelector('button')!.addEventListener('click', () => {
    desk.insertAdjacentHTML('beforeend', '<dialog open><input role="combobox"></dialog>');
    desk.querySelector('input')!.focus();
  });
};
const inLine = () => document.querySelector<HTMLInputElement>('dialog[open] input')?.value;
const asks = () => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  (document.activeElement as HTMLInputElement).value = '10 charts';
};
// Catches: Ctrl K in the first moment of the picture, and a search line that never comes (real Chrome on Windows, 29 Dec 2026).
it('opens the line with it although the page was asked for while the window was only being drawn', async () => {
  deskStands();
  await first();
  asks();
  await stands();
  await vi.waitFor(() => act(async () => expect(inLine()).toBe('10 charts')), { timeout: 4_000 });
});
// Catches: what the app itself held, because it was sooner than the picture, opened behind the window or lost.
it('takes what the app has held, and what of it was pasted', async () => {
  const entry = listenForSearch(''),
    pasted = vi.fn();
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true, cancelable: true }));
  const clipboardData = new DataTransfer();
  clipboardData.setData('text', ' charts');
  document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  deskStands();
  document.addEventListener('paste', pasted);
  const at = document.body.appendChild(document.createElement('div'));
  around.show();
  root = createRoot(at);
  await act(async () => root!.render(<Around entry={entry} />));
  await vi.waitFor(() => act(async () => expect(inLine()).toBe('10 charts')), { timeout: 4_000 });
  document.removeEventListener('paste', pasted);
  expect(pasted).toHaveBeenCalledOnce();
});
// Catches: the welcome giving the desk the letters but leaving their selection behind.
it('keeps a selection from before the welcome all the way to the visible field', async () => {
  const entry = listenForSearch('$100');
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
  deskStands();
  around.show();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(<Around entry={entry} />));
  await vi.waitFor(() => act(async () => expect(inLine()).toBe('$100')), { timeout: 4_000 });
  const el = document.querySelector<HTMLInputElement>('dialog[open] input')!;
  expect([el.selectionStart, el.selectionEnd]).toEqual([0, 4]);
});

it('keeps the moving end of a backwards selection through the welcome', async () => {
  const entry = listenForSearch('$100');
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true }));
  deskStands();
  around.show();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(<Around entry={entry} />));
  await vi.waitFor(() => act(async () => expect(inLine()).toBe('$100')), { timeout: 4_000 });
  const el = document.querySelector<HTMLInputElement>('dialog[open] input')!;
  expect([el.selectionStart, el.selectionEnd, el.selectionDirection]).toEqual([3, 4, 'backward']);
});

// Catches: what was typed thrown away because the desk's own files come later than the window's.
it.each(['stays', 'has pressed Skip'])(
  'keeps it until the desk is here, for whoever %s',
  async (who) => {
    await first();
    if (who !== 'stays') ahead()!.querySelector<HTMLElement>('.ar-quiet')!.click();
    asks();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    await stands();
    await act(async () => void (await vi.advanceTimersByTimeAsync(12_000)));
    expect(document.querySelector<HTMLInputElement>('.ar .ar-held')?.value).toBe('10 charts');
    deskStands();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_500)));
    expect(inLine()).toBe('10 charts');
  },
  12_000,
);
// Catches: a key that goes past the picture and the window in the moment between them.
it('hears Escape in the very moment the window stands', async () => {
  await first();
  asks();
  const at = document.body.appendChild(document.createElement('div')),
    e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  const took = around.takesOver;
  vi.spyOn(around, 'takesOver').mockImplementationOnce(() => {
    const pressed = took();
    queueMicrotask(() => document.body.dispatchEvent(e));
    return pressed;
  });
  around.show();
  root = createRoot(at);
  await act(async () => root!.render(<Around />));
  expect(e.defaultPrevented).toBe(true);
  expect(document.querySelector('.ar-held')).toBeNull();
});
it('asks for the search with the very keys of the desk', () => {
  for (const key of ['k', 'K', 'j'])
    for (let n = 0; n < 16; n++) {
      const e = { key, metaKey: !!(n & 1), ctrlKey: !!(n & 2), altKey: !!(n & 4), shiftKey: !!(n & 8) };
      expect(asksFor(e)).toBe(isSearchKey(e));
    }
});

// Catches: the welcome for new people that shows itself for a moment to somebody who signed in elsewhere before.
it.each([
  ['somebody signed in', '', 200, false],
  ['nobody anybody knows', '', 401, true],
  ['somebody signed in whose link asks for it', '?around', 200, true],
])('comes, or doesn’t, to %s', async (_who, search, status, comes_) => {
  vi.stubGlobal('__ifcAsked', { answer: Promise.resolve(new Response(null, { status })) });
  vi.stubGlobal('location', { search });
  await first();
  expect(!!ahead()).toBe(comes_);
});

it('goes out of the way of the page’s own word that something is missing', async () => {
  await first();
  document.body.append(Object.assign(document.createElement('div'), { id: 'stopped' }));
  await vi.waitFor(() => expect(ahead()).toBeNull());
});

// Catches: a welcome that comes after the app has decided, lies over it and is never taken away.
it('stays away once the app has decided without it', async () => {
  around.takesOver();
  await first();
  expect(ahead()).toBeNull();
});
