import {
  DESK_KEY_ACTIONS,
  DESK_LAYOUT_KEY_ACTIONS,
  TICKET_SIZE_KEYS,
  boundKey,
  deskKeyHolder,
  deskKeyRefusal,
  type DeskKey,
  type DeskKeyAction,
  type DeskKeyRefusal,
  type DeskKeys,
} from '@intafaced/contracts/desk-settings-preferences';
import { useContext } from 'react';
import { currentPreferences } from '../../../../shared/preferences';
import { typing } from '../../../../shared/typing';
import type { VenueMarket } from '../../venue-api';
import { DeskSettingsContext, keptSettings, type DeskSettingsValue } from './desk-settings';

export { boundKey, type DeskKey, type DeskKeyAction, type DeskKeys };

export type KeyEvent = Pick<
  KeyboardEvent,
  'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'repeat' | 'defaultPrevented' | 'target'
>;

const DIALOG = 'dialog[open], [role="dialog"]:not([data-trading-keys]), [role="alertdialog"]';

const isShownDialog = (el: Element) =>
  !(el.tagName === 'DIALOG' && !el.hasAttribute('open')) && el.closest('[hidden], [aria-hidden="true"], [inert]') === null;

export const dialogOpen = (target: EventTarget | null, doc: Document | null) => {
  const hit = typeof Element !== 'undefined' && target instanceof Element ? target.closest(DIALOG) : null;
  if (hit !== null && isShownDialog(hit)) return true;
  if (doc === null) return false;
  for (const node of doc.querySelectorAll(DIALOG)) if (isShownDialog(node)) return true;
  return false;
};

export const deskKeysOn = () => currentPreferences().deskKeys;

const TAKES_NO_LETTERS = ['checkbox', 'radio', 'range', 'button', 'submit', 'reset'];
const OPEN_LIST = '[role="menu"], [role="listbox"], [role="combobox"][aria-expanded="true"]';

const takesLetters = (target: EventTarget | null) =>
  typing(target) && !(target instanceof HTMLInputElement && TAKES_NO_LETTERS.includes(target.type));

const pickingFromList = (target: EventTarget | null) =>
  typeof Element !== 'undefined' && target instanceof Element && target.closest(OPEN_LIST) !== null;

export const keysBlocked = (e: KeyEvent, doc: Document | null) =>
  !deskKeysOn() ||
  e.defaultPrevented ||
  e.ctrlKey ||
  e.metaKey ||
  takesLetters(e.target) ||
  pickingFromList(e.target) ||
  dialogOpen(e.target, doc);

const sameKey = (a: DeskKey, b: Pick<DeskKey, 'code' | 'shift' | 'alt'>) => a.code === b.code && a.shift === b.shift && a.alt === b.alt;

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

const SIZE_KEY_CODES = Array.from({ length: TICKET_SIZE_KEYS }, (_, at): DeskKey => ({ code: `Digit${at + 1}`, shift: false, alt: false }));

export const freeSizeKeys = (keys: DeskKeys | undefined): readonly (DeskKey | null)[] =>
  SIZE_KEY_CODES.map((key) => (deskKeyHolder(keys, null, key) === null ? key : null));

export const chartRiskKeyFree = (keys: DeskKeys | undefined): boolean =>
  deskKeyHolder(keys, null, { code: 'KeyR', shift: false, alt: false }) === null;

export function sizeKeyOf(e: KeyEvent, keys: DeskKeys | undefined): number | null {
  if (e.repeat || keysBlocked(e, typeof document === 'undefined' ? null : document)) return null;
  const at = freeSizeKeys(keys).findIndex((key) => key !== null && sameKey(key, { code: e.code, shift: e.shiftKey, alt: e.altKey }));
  return at < 0 ? null : at;
}

export function useBoundKeys(): DeskKeys | undefined {
  const record = useContext(DeskSettingsContext);
  return record ? keptSettings(record.record).keys : undefined;
}

export function withDeskKey(value: DeskSettingsValue, action: DeskKeyAction, key: DeskKey | null | undefined): DeskSettingsValue {
  const bound: Record<string, DeskKey | null> = { ...value.keys?.bound };
  if (key === undefined) delete bound[action];
  else bound[action] = key;
  const { bound: _old, ...restKeys } = value.keys ?? {};
  const keys = Object.keys(bound).length > 0 ? { ...restKeys, bound } : restKeys;
  const { keys: _keys, ...rest } = value;
  return Object.keys(keys).length > 0 ? { ...rest, keys } : rest;
}

export function withDefaultKeys(value: DeskSettingsValue): DeskSettingsValue {
  const { keys: _keys, ...rest } = value;
  return rest;
}

export type KeyRefusal = { kind: DeskKeyRefusal } | { kind: 'held'; by: DeskKeyAction };

export function keyRefusalOf(keys: DeskKeys | undefined, action: DeskKeyAction, key: DeskKey): KeyRefusal | null {
  const refused = deskKeyRefusal(action, key);
  if (refused) return { kind: refused };
  const by = deskKeyHolder(keys, action, key);
  return by ? { kind: 'held', by } : null;
}

const MODIFIER = /^(Shift|Alt|Control|Meta|OS|CapsLock|Fn)(Left|Right)?$/;

export function recordedKey(e: Pick<KeyboardEvent, 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>): DeskKey | 'modified' | null {
  if (MODIFIER.test(e.code)) return null;
  if (e.ctrlKey || e.metaKey) return 'modified';
  return { code: e.code, shift: e.shiftKey, alt: e.altKey };
}

export const KEY_ACTION_WORDS = {
  buyMarket: 'Key buy market',
  sellMarket: 'Key sell market',
  buyLimit: 'Key buy limit',
  sellLimit: 'Key sell limit',
  focusSize: 'Key size',
  flatten: 'Key flatten',
  closePosition: 'Key close position',
  cancelOrders: 'Key cancel orders',
  settings: 'Key settings',
  previousLayout: 'Key previous layout',
  nextLayout: 'Key next layout',
  newLayout: 'Key new layout',
} as const satisfies Record<DeskKeyAction, string>;

type MarketKeyAction = 'flatten' | 'closePosition' | 'cancelOrders';
const ON_A_POSITION: readonly MarketKeyAction[] = ['flatten', 'closePosition', 'cancelOrders'];
const ON_ORDERS_ONLY: readonly MarketKeyAction[] = ['cancelOrders'];

export interface KeyMarket {
  readonly symbol: string;
  readonly acts: readonly MarketKeyAction[];
}

export const keyMarketOf = (desk: VenueMarket['kind'], { symbol, kind }: Pick<VenueMarket, 'symbol' | 'kind'>): KeyMarket => ({
  symbol,
  acts: kind !== desk ? [] : kind === 'perpetual' ? ON_A_POSITION : ON_ORDERS_ONLY,
});

export const isDeskKeyAction = (name: string | undefined): name is DeskKeyAction =>
  name !== undefined && (DESK_KEY_ACTIONS as readonly string[]).includes(name);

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

function codeName(code: string): string {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1]!;
  return NAMED[code] ?? code;
}

export function keyParts(key: DeskKey, alt: string): string[] {
  return [...(key.alt ? [alt] : []), ...(key.shift ? ['Shift'] : []), codeName(key.code)];
}
