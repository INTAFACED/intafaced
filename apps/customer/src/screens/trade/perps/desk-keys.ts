/**
 * The desk's keys a person can change (`trade.desk.settings.keys`, kept with the account): the six trading keys, Settings,
 * and the previous, next and new layout keys. The defaults and every rule for which key an action may take are the
 * contract's (`@intafaced/contracts/desk-settings-preferences`), so the screen refuses what the server would. Every desk key
 * goes through `keyActionOf`: matched on `KeyboardEvent.code`, never with Ctrl or ⌘, and never while the person types in a
 * field, a dialog is open, or the desk's keys are switched off (the account's `deskKeys`, Settings → Display or the
 * shortcuts list). Only Ctrl or ⌘ with / opens that list, whatever the switch says: the way back to it.
 */
import {
  DESK_KEY_ACTIONS,
  DESK_LAYOUT_KEY_ACTIONS,
  boundKey,
  deskKeyHolder,
  deskKeyRefusal,
  type DeskKey,
  type DeskKeyAction,
  type DeskKeyRefusal,
  type DeskKeys,
} from '@intafaced/contracts/desk-settings-preferences';
import { useContext } from 'react';
import { currentPreferences } from '../../../shared/preferences';
import { DeskSettingsContext, keptSettings, type DeskSettingsValue } from './desk-settings';

export { boundKey, type DeskKey, type DeskKeyAction, type DeskKeys };

export type KeyEvent = Pick<
  KeyboardEvent,
  'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'repeat' | 'defaultPrevented' | 'target'
>;

/** Whether the person is typing in a field: a key there is the field's own. */
export const typing = (target: EventTarget | null) =>
  typeof HTMLElement !== 'undefined' &&
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** The floating order ticket is a dialog the desk's keys work beside, as they do beside a docked one. */
const DIALOG = 'dialog[open], [role="dialog"]:not([data-trading-keys]), [role="alertdialog"]';

/** A dialog node that is open and shown on screen (never a closed <dialog> or a hidden/inert wrapper kept mounted). */
const isShownDialog = (el: Element) =>
  !(el.tagName === 'DIALOG' && !el.hasAttribute('open')) && el.closest('[hidden], [aria-hidden="true"], [inert]') === null;

/** Whether a dialog is open over the desk (the floating ticket aside): every desk key waits for it. */
export const dialogOpen = (target: EventTarget | null, doc: Document | null) => {
  const hit = typeof Element !== 'undefined' && target instanceof Element ? target.closest(DIALOG) : null;
  if (hit !== null && isShownDialog(hit)) return true;
  if (doc === null) return false;
  for (const node of doc.querySelectorAll(DIALOG)) if (isShownDialog(node)) return true;
  return false;
};

/** Whether the desk's keys are switched on (the account's `deskKeys`). */
export const deskKeysOn = () => currentPreferences().deskKeys;

/**
 * Whether no desk key may act on this press: the keys switched off, already handled, Ctrl or ⌘ held (the browser's), the
 * person typing in a field, or a dialog open. The one check every desk key shares, the layout keys' too.
 */
export const keysBlocked = (e: KeyEvent, doc: Document | null) =>
  !deskKeysOn() || e.defaultPrevented || e.ctrlKey || e.metaKey || typing(e.target) || dialogOpen(e.target, doc);

const sameKey = (a: DeskKey, b: Pick<DeskKey, 'code' | 'shift' | 'alt'>) => a.code === b.code && a.shift === b.shift && a.alt === b.alt;

/**
 * The action this press is, through the person's keys, or null. A held key's repeats act only for the layout keys (holding
 * Option → walks the layouts); a trading key acts once per press.
 */
export function keyActionOf(
  e: KeyEvent,
  keys: DeskKeys | undefined,
  doc: Document | null = typeof document === 'undefined' ? null : document,
): DeskKeyAction | null {
  if (keysBlocked(e, doc)) return null;
  const pressed = { code: e.code, shift: e.shiftKey, alt: e.altKey };
  const action = DESK_KEY_ACTIONS.find((one) => {
    const key = boundKey(keys, one);
    return key !== null && sameKey(key, pressed);
  });
  if (!action) return null;
  return e.repeat && !DESK_LAYOUT_KEY_ACTIONS.includes(action) ? null : action;
}

/** The person's keys as kept now: none changed while the account's record is unread, or off the desk. */
export function useBoundKeys(): DeskKeys | undefined {
  const record = useContext(DeskSettingsContext);
  return record ? keptSettings(record.record).keys : undefined;
}

/** The settings with `action` given `key` (null: no key), or back to its default (undefined); every other field kept as read. */
export function withDeskKey(value: DeskSettingsValue, action: DeskKeyAction, key: DeskKey | null | undefined): DeskSettingsValue {
  const bound: Record<string, DeskKey | null> = { ...value.keys?.bound };
  if (key === undefined) delete bound[action];
  else bound[action] = key;
  const { bound: _old, ...restKeys } = value.keys ?? {};
  const keys = Object.keys(bound).length > 0 ? { ...restKeys, bound } : restKeys;
  const { keys: _keys, ...rest } = value;
  return Object.keys(keys).length > 0 ? { ...rest, keys } : rest;
}

/** The settings with every key back to its default; every other field kept as read. */
export function withDefaultKeys(value: DeskSettingsValue): DeskSettingsValue {
  const { keys: _keys, ...rest } = value;
  return rest;
}

/** Why a key can't be given to `action`: one of the contract's refusals, or the other action that holds it. */
export type KeyRefusal = { kind: DeskKeyRefusal } | { kind: 'held'; by: DeskKeyAction };

/** Whether `action` may take `key` under the person's keys: null when it may. No key is ever swapped silently. */
export function keyRefusalOf(keys: DeskKeys | undefined, action: DeskKeyAction, key: DeskKey): KeyRefusal | null {
  const refused = deskKeyRefusal(action, key);
  if (refused) return { kind: refused };
  const by = deskKeyHolder(keys, action, key);
  return by ? { kind: 'held', by } : null;
}

/** The modifier keys themselves: a press of one alone records nothing yet. */
const MODIFIER = /^(Shift|Alt|Control|Meta|OS|CapsLock|Fn)(Left|Right)?$/;

/** The key a press records, or null while only a modifier is down. Ctrl or ⌘ is kept as a refused key (`key_kept`). */
export function recordedKey(e: Pick<KeyboardEvent, 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>): DeskKey | 'modified' | null {
  if (MODIFIER.test(e.code)) return null;
  if (e.ctrlKey || e.metaKey) return 'modified';
  return { code: e.code, shift: e.shiftKey, alt: e.altKey };
}

const NAMED: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: '’',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
  IntlBackslash: '§',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};

/** A key's name as printed on a US keyboard: B, 7, comma, ←. */
export function codeName(code: string): string {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1]!;
  return NAMED[code] ?? code;
}

/** The keys pressed together for `key`, as the shortcuts list prints them. */
export function keyParts(key: DeskKey, alt: string): string[] {
  return [...(key.alt ? [alt] : []), ...(key.shift ? ['Shift'] : []), codeName(key.code)];
}
