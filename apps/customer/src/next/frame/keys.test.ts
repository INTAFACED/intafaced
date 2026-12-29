// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { firstKeys } from '../base/first-keys';
import { openSize } from '../base/size';
import keys from './keys';

/** What anything else on the page hears, the browser's own keys with it. */
let hears: string[] = [];
const listen = (e: Event) => void hears.push((e as KeyboardEvent).key);
/** False: the browser does nothing with it either. */
const press = (key: string, more: KeyboardEventInit = {}): boolean =>
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...more }),
  );
const ctrlK = () => press('k', { ctrlKey: true });
const line = () => document.querySelector<HTMLInputElement>('html > input');
/** As a browser does with a key that nobody kept from it. */
const writes = (words: string): void => {
  for (const key of words) {
    const goes = press(key),
      at = document.activeElement;
    if (!goes || !(at instanceof HTMLInputElement)) continue;
    const from = at.selectionStart!;
    at.value = at.value.slice(0, from) + key + at.value.slice(at.selectionEnd!);
    at.setSelectionRange(from + 1, from + 1);
  }
};

beforeEach(() => {
  hears = [];
  window.addEventListener('keydown', listen);
});
afterEach(() => {
  window.__ifcKeys?.ends();
  delete window.__ifcKeys;
  window.removeEventListener('keydown', listen);
  document.body.replaceChildren();
});

// Catches: Ctrl K that goes to the browser because the app isn't here, and an amount that loses its first digits or reaches the page behind.
it('gives the search every letter that was typed before the app was here', () => {
  keys(false);
  expect(ctrlK()).toBe(false);
  writes('$100.05 ET');
  const entry = firstKeys()!;
  expect(entry.searching()).toBe(true);
  // The app is here, the desk isn't. What sets the page's size begins to listen now.
  const over = openSize('test', { sharp: 1, plain: 1 }, () => false),
    was = document.documentElement.style.zoom;
  writes('H 0-');
  expect(document.documentElement.style.zoom).toBe(was);
  over();
  expect([entry.selection().slice(0, 2), entry.pasted(), entry.words()]).toEqual([[14, 14], false, '$100.05 ETH 0-']);
  expect(hears).toEqual([]);
  // Once, and nothing of it is left on the page.
  expect([entry.searching(), entry.words(), line()]).toEqual([false, '', null]);
  writes('s');
  expect(ctrlK()).toBe(true);
  expect(hears).toEqual(['s', 'k']);
});
// Catches: a change in the middle, a mark or a paste that the search line knows nothing of.
it('takes the place they write at, what they marked and what they pasted along', () => {
  keys(false);
  ctrlK();
  writes('$10 ETH');
  line()!.setSelectionRange(3, 3);
  writes('0.05');
  line()!.dispatchEvent(new Event('paste', { bubbles: true }));
  line()!.setSelectionRange(0, 7);
  const entry = firstKeys()!;
  expect([entry.selection().slice(0, 2), entry.pasted(), entry.words()]).toEqual([[0, 7], true, '$100.05 ETH']);
});
// Catches: Enter or Tab that does something before anybody has seen what it would do.
it('sends and leaves nothing by a key', () => {
  keys(false);
  ctrlK();
  writes('buy $100 ETH');
  expect(['Enter', 'Tab', 'ArrowDown'].map((key) => press(key))).toEqual([false, false, false]);
  expect(ctrlK()).toBe(false);
  expect([hears, firstKeys()!.words()]).toEqual([[], 'buy $100 ETH']);
});
it('is over with Escape, and can be asked for again, before the app is here and after', () => {
  keys(false);
  ctrlK();
  writes('sb');
  press('Escape');
  expect(line()).toBeNull();
  writes('x');
  expect(hears).toEqual(['x']);
  const entry = firstKeys()!;
  expect(entry.searching()).toBe(false);
  ctrlK();
  writes('gold');
  expect([entry.searching(), entry.words()]).toEqual([true, 'gold']);
});
it('holds from the first letter on where the press before it was for the search', () => {
  keys(true);
  writes('$100');
  expect([hears, firstKeys()!.words()]).toEqual([[], '$100']);
});
// Catches: two who hold the same keys, and a page that keeps the keys of somebody who never asked for the search.
it('leaves every key alone until it is asked, and to the app from then on', () => {
  keys(false);
  writes('s');
  expect(press('k')).toBe(true);
  expect(hears).toEqual(['s', 'k']);
  expect(firstKeys()).toBeNull();
  expect(ctrlK()).toBe(true);
  expect([line(), window.__ifcKeys, firstKeys()]).toEqual([null, undefined, null]);
});
// Catches: Ctrl K on Home between the app's start and its line, which nobody else would hear.
it('hears the first press also after the app has begun, where the page has nobody else for it', () => {
  keys(false);
  const entry = firstKeys(true)!;
  expect(entry.searching()).toBe(false);
  expect(ctrlK()).toBe(false);
  writes('$100');
  expect([entry.searching(), entry.words(), hears]).toEqual([true, '$100', []]);
  expect(firstKeys(true)).toBeNull();
});
it('stops when something else is opened', () => {
  keys(false);
  ctrlK();
  firstKeys()!.cancel();
  writes('x');
  expect([line(), hears]).toEqual([null, ['x']]);
});
// Catches: letters lost after a press beside the field, which has taken the keyboard from it.
it('has the keyboard back with the next key', () => {
  keys(false);
  ctrlK();
  writes('$1');
  line()!.blur();
  writes('00');
  expect(firstKeys()!.words()).toBe('$100');
});
