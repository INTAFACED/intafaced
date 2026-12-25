// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { listenForSide } from './desk-entry';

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
