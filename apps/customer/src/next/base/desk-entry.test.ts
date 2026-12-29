// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { listenForSearch, listenForSide, searchHeld } from './desk-entry';
import { openSize, pageSize } from './size';

const keys = { 'Sell at market': 'S', 'Buy at market': 'B', 'Buy at limit': 'Shift+B', 'Close market': 'F' };
const press = (key: string, extra: KeyboardEventInit = {}, target: EventTarget = window) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));

describe('while the desk code is loading', () => {
  it('keeps the last side once, without carrying the next Enter into the ticket', () => {
    const opening = listenForSide();
    expect(press('b')).toBe(false);
    expect(press('s')).toBe(false);
    expect(press('Enter')).toBe(true);
    expect(opening.take(keys)).toBe('Sell at market');
    expect(opening.take(keys)).toBeNull();
    expect(press('b')).toBe(true);
  });

  it('respects a limit binding and never turns a rebound side key into a close', () => {
    const limit = listenForSide();
    press('B', { shiftKey: true });
    expect(limit.take(keys)).toBe('Buy at limit');
    const close = listenForSide();
    press('s');
    expect(close.take({ 'Sell at market': 'K', 'Close market': 'S' })).toBeNull();
  });

  it('ignores composing, editing, modifiers, repeats and keys that could commit a trade', () => {
    for (const init of [{ isComposing: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }]) {
      const opening = listenForSide();
      expect(press('s', init)).toBe(true);
      expect(opening.take(keys)).toBeNull();
    }
    const editing = listenForSide();
    const field = document.body.appendChild(document.createElement('input'));
    expect(press('s', {}, field)).toBe(true);
    field.remove();
    expect(editing.take(keys)).toBeNull();
    const opening = listenForSide();
    for (const key of ['Enter', 'f', '1', ' ']) expect(press(key)).toBe(true);
    expect(opening.take(keys)).toBeNull();
  });

  it('forgets a choice on cancellation, another click, leaving the page or changing tabs', () => {
    for (const cancel of [
      () => press('Escape'),
      () => window.dispatchEvent(new Event('pointerdown')),
      () => window.dispatchEvent(new Event('blur')),
      () => document.dispatchEvent(new Event('visibilitychange')),
    ]) {
      const opening = listenForSide();
      press('s');
      cancel();
      expect(press('b')).toBe(true);
      expect(opening.take(keys)).toBeNull();
    }
  });
});

describe('what is typed for the search before its field is here', () => {
  const types = (words: string) => [...words].forEach((one) => press(one, {}, document.body));
  // Catches: "$100" that arrives as "$1", because the keys of the page's own size were heard first (a slowed Chromium, 29 Dec 2026).
  it.each(['$100 ETH', '10 charts majors 15m', 'btc -0.50 +3% =_', '-4%'])(
    'keeps every digit and sign of “%s”, and the page its size',
    (words) => {
      vi.stubGlobal('matchMedia', () => new EventTarget());
      const over = openSize('test', { sharp: 1, plain: 1 }, searchHeld),
        entry = listenForSearch();
      press('k', { ctrlKey: true }, document.body);
      types(words);
      expect(pageSize.read()).toBe(1);
      expect(entry.words()).toBe(words);
      // Afterwards they are the page's again.
      expect(press('-', {}, document.body)).toBe(false);
      expect(pageSize.read()).not.toBe(1);
      expect(press('0', {}, document.body)).toBe(false);
      expect(pageSize.read()).toBe(1);
      over();
      vi.unstubAllGlobals();
    },
  );
  // Catches: moving left while the page still has the keyboard appends the digit instead.
  it('edits at the cursor and hands its place to the field', () => {
    const entry = listenForSearch('$100');
    expect(press('ArrowLeft')).toBe(false);
    types('5');
    expect(entry.selection()).toEqual([4, 4, 'none']);
    expect(entry.words()).toBe('$1050');
    const change = listenForSearch('$120');
    press('ArrowLeft');
    press('Backspace');
    expect(change.words()).toBe('$10');
    const range = listenForSearch('ETH 🚀10');
    press('Home');
    press('ArrowRight', { ctrlKey: true });
    press('ArrowRight');
    press('ArrowRight', { shiftKey: true });
    expect(range.selection()).toEqual([4, 6, 'forward']);
    press('Delete');
    press('End');
    press('ArrowLeft', { shiftKey: true });
    expect(range.selection()).toEqual([5, 6, 'backward']);
    types('5');
    expect(range.words()).toBe('ETH 15');
  });
  it.each([{ ctrlKey: true }, { metaKey: true }])('replaces what was selected before the line opens with %o', (modifier) => {
    const entry = listenForSearch('$100');
    expect(press('a', modifier)).toBe(false);
    expect(entry.selection()).toEqual([0, 4, 'forward']);
    types('$25');
    expect(entry.words()).toBe('$25');
    const pasted = listenForSearch('$100');
    press('a', modifier);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text', ' $25 ');
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    expect(pasted.pasted()).toBe(true);
    expect(pasted.words()).toBe('$25');
  });
  it('takes a letter, a word or all of it back, as a field does', () => {
    const entry = listenForSearch('');
    types('risk 🚀');
    press('Backspace');
    types('$10');
    press('Backspace', { ctrlKey: true });
    types('$25');
    expect(entry.words()).toBe('risk $25');
    const all = listenForSearch('');
    types('sell');
    press('Backspace', { metaKey: true });
    types('buy');
    expect(all.words()).toBe('buy');
  });
  it('writes what AltGr writes, and leaves the shortcuts to the browser', () => {
    const entry = listenForSearch(''),
      euro = new KeyboardEvent('keydown', { key: '€', ctrlKey: true, altKey: true, cancelable: true });
    euro.getModifierState = (name) => name === 'AltGraph';
    window.dispatchEvent(euro);
    expect(press('r', { ctrlKey: true })).toBe(true);
    expect(entry.words()).toBe('€');
  });
  // Catches: an idea pasted in that moment that goes nowhere, or is read as typed words.
  it('takes what is pasted, in one line, and says that it was', () => {
    const entry = listenForSearch(''),
      clipboardData = new DataTransfer();
    clipboardData.setData('text', ' LONG $ETH\nrisk $100 ');
    const e = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
    document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(entry.pasted()).toBe(true);
    expect(entry.words()).toBe('LONG $ETH risk $100');
    const none = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
    document.body.dispatchEvent(none);
    expect(none.defaultPrevented).toBe(false);
  });
  it('holds nothing any more once it is given up', () => {
    const entry = listenForSearch();
    expect(searchHeld()).toBe(false);
    press('k', { ctrlKey: true });
    expect(searchHeld()).toBe(true);
    press('Escape');
    expect([searchHeld(), entry.searching(), press('0')]).toEqual([false, false, true]);
  });
});
