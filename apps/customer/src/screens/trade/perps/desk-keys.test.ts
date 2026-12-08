// @vitest-environment happy-dom
// The desk's keys a person can change (issue 12966): every desk key goes through one matcher, by `code`; a changed key
// replaces its default; a key held by another action is refused by that action's name, never swapped; switched off, no
// desk key acts; and the writes keep every other setting.
import { afterEach, describe, expect, it } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import {
  codeName,
  keyActionOf,
  keyParts,
  keyRefusalOf,
  recordedKey,
  withDefaultKeys,
  withDeskKey,
  type DeskKeys,
  type KeyEvent,
} from './desk-keys';

const press = (code: string, more: Partial<KeyEvent> = {}): KeyEvent => ({
  code,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  repeat: false,
  defaultPrevented: false,
  target: document.body,
  ...more,
});

afterEach(() => {
  savePreferences({ deskKeys: true });
  document.body.replaceChildren();
});

describe('keyActionOf: the one matcher every desk key goes through', () => {
  it("matches today's keys by code until a person changes them", () => {
    expect(keyActionOf(press('KeyB'), undefined)).toBe('buyMarket');
    expect(keyActionOf(press('KeyB', { shiftKey: true }), undefined)).toBe('buyLimit');
    expect(keyActionOf(press('KeyQ', { shiftKey: true }), undefined)).toBe('focusSize');
    expect(keyActionOf(press('KeyQ'), undefined)).toBeNull();
    expect(keyActionOf(press('Comma'), undefined)).toBe('settings');
    expect(keyActionOf(press('ArrowRight', { altKey: true }), undefined)).toBe('nextLayout');
    expect(keyActionOf(press('KeyN', { altKey: true }), undefined)).toBe('newLayout');
    expect(keyActionOf(press('KeyN'), undefined)).toBeNull();
  });

  it('a changed key replaces its default, and a cleared one has none', () => {
    const keys: DeskKeys = { bound: { buyMarket: { code: 'KeyV', shift: false, alt: false }, flatten: null } };
    expect(keyActionOf(press('KeyV'), keys)).toBe('buyMarket');
    expect(keyActionOf(press('KeyB'), keys)).toBeNull();
    expect(keyActionOf(press('KeyF'), keys)).toBeNull();
    expect(keyActionOf(press('KeyS'), keys)).toBe('sellMarket');
  });

  it('never with Ctrl or ⌘, typing in a field, a dialog open, or already handled', () => {
    expect(keyActionOf(press('KeyB', { ctrlKey: true }), undefined)).toBeNull();
    expect(keyActionOf(press('ArrowRight', { altKey: true, metaKey: true }), undefined)).toBeNull();
    const field = document.createElement('input');
    document.body.append(field);
    expect(keyActionOf(press('KeyB', { target: field }), undefined)).toBeNull();
    expect(keyActionOf(press('KeyB', { defaultPrevented: true }), undefined)).toBeNull();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    expect(keyActionOf(press('KeyB'), undefined, document)).toBeNull();
    expect(keyActionOf(press('ArrowRight', { altKey: true }), undefined, document)).toBeNull();
  });

  it('a held key repeats only for the layout keys', () => {
    expect(keyActionOf(press('KeyB', { repeat: true }), undefined)).toBeNull();
    expect(keyActionOf(press('ArrowRight', { altKey: true, repeat: true }), undefined)).toBe('nextLayout');
  });

  it('switched off, no desk key acts, the changed ones too', () => {
    savePreferences({ deskKeys: false });
    const keys: DeskKeys = { bound: { settings: { code: 'KeyO', shift: false, alt: false } } };
    for (const e of [press('KeyB'), press('KeyO'), press('ArrowLeft', { altKey: true }), press('KeyN', { altKey: true })])
      expect(keyActionOf(e, keys)).toBeNull();
  });
});

describe('keyRefusalOf: which key an action may take', () => {
  it('refuses a key another action holds, naming it, and swaps nothing', () => {
    expect(keyRefusalOf(undefined, 'settings', { code: 'KeyB', shift: false, alt: false })).toEqual({ kind: 'held', by: 'buyMarket' });
    const keys: DeskKeys = { bound: { buyMarket: { code: 'KeyV', shift: false, alt: false } } };
    expect(keyRefusalOf(keys, 'settings', { code: 'KeyB', shift: false, alt: false })).toBeNull();
    expect(keyRefusalOf(keys, 'settings', { code: 'KeyV', shift: false, alt: false })).toEqual({ kind: 'held', by: 'buyMarket' });
    // Its own key again is no clash.
    expect(keyRefusalOf(undefined, 'buyMarket', { code: 'KeyB', shift: false, alt: false })).toBeNull();
  });

  it("refuses the browser's keys and the fixed desk keys, and the wrong modifier for the kind of action", () => {
    for (const code of ['Tab', 'Enter', 'Space', 'Escape', 'Backspace', 'Delete', 'Slash', 'Minus', 'Equal', 'F5'])
      expect(keyRefusalOf(undefined, 'settings', { code, shift: false, alt: false }), code).toEqual({ kind: 'key_kept' });
    expect(keyRefusalOf(undefined, 'settings', { code: 'ArrowUp', shift: false, alt: false })).toEqual({ kind: 'key_kept' });
    expect(keyRefusalOf(undefined, 'nextLayout', { code: 'Digit3', shift: false, alt: true })).toEqual({ kind: 'key_kept' });
    expect(keyRefusalOf(undefined, 'nextLayout', { code: 'KeyD', shift: false, alt: true })).toEqual({ kind: 'key_kept' });
    expect(keyRefusalOf(undefined, 'nextLayout', { code: 'KeyL', shift: false, alt: false })).toEqual({ kind: 'alt_needed' });
    expect(keyRefusalOf(undefined, 'flatten', { code: 'KeyL', shift: false, alt: true })).toEqual({ kind: 'alt_refused' });
    expect(keyRefusalOf(undefined, 'nextLayout', { code: 'PageDown', shift: false, alt: true })).toBeNull();
  });
});

describe('the writes and the names', () => {
  it('withDeskKey sets, clears and forgets one key, every other setting kept; withDefaultKeys forgets them all', () => {
    const start = { orders: { perpetual: { timeInForce: 'GTC' } } } as const;
    const set = withDeskKey(start, 'buyMarket', { code: 'KeyV', shift: false, alt: false });
    expect(set).toEqual({ ...start, keys: { bound: { buyMarket: { code: 'KeyV', shift: false, alt: false } } } });
    const cleared = withDeskKey(set, 'flatten', null);
    expect(cleared.keys?.bound).toEqual({ buyMarket: { code: 'KeyV', shift: false, alt: false }, flatten: null });
    expect(withDeskKey(withDeskKey(cleared, 'flatten', undefined), 'buyMarket', undefined)).toEqual(start);
    expect(withDefaultKeys(cleared)).toEqual(start);
  });

  it('a press records its key, a modifier alone nothing, and Ctrl or ⌘ is refused', () => {
    expect(recordedKey({ code: 'KeyO', shiftKey: true, altKey: false, ctrlKey: false, metaKey: false })).toEqual({
      code: 'KeyO',
      shift: true,
      alt: false,
    });
    expect(recordedKey({ code: 'ShiftLeft', shiftKey: true, altKey: false, ctrlKey: false, metaKey: false })).toBeNull();
    expect(recordedKey({ code: 'KeyO', shiftKey: false, altKey: false, ctrlKey: true, metaKey: false })).toBe('modified');
  });

  it('names a key as a US keyboard prints it', () => {
    expect(codeName('KeyB')).toBe('B');
    expect(codeName('Digit7')).toBe('7');
    expect(codeName('Comma')).toBe(',');
    expect(keyParts({ code: 'ArrowLeft', shift: true, alt: true }, 'Alt')).toEqual(['Alt', 'Shift', '←']);
  });
});
