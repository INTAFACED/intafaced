/**
 * The perp desk's trading keys (the redesign's Trading shortcuts): B buys and S sells at market, Shift+B buys a
 * limit at the ask, Shift+S sells a limit at the bid, Shift+Q puts focus on the size field, F starts the flatten hold.
 * B, S and F act on the market of the chart, ladder or asset panel last pointed at or focused, else the desk's (the frame
 * passes it in): F closes and cancels open on that market alone, never the whole account as the Flatten button does.
 * Each only fills the ticket and opens its review, or starts the same 0.65 s hold as the Flatten button, which letting go
 * of F ends: no key sends an order. Keys do nothing while focus is in a text field or a dialog is open, nor with Ctrl,
 * ⌘ or Option held (the browser's and the layouts' own keys), nor at all once the person turns the desk's single keys off
 * (Settings → Display, or Keyboard shortcuts: the account's `deskKeys`, WCAG 2.1.4).
 */
import type { RefObject } from 'react';
import type { DeskKeys } from '../futures/VenueFuturesDesk';
import { useEventListener } from '../../../shared/outside';
import { currentPreferences } from '../../../shared/preferences';

export type TradingKey = { kind: 'trade'; side: 'buy' | 'sell'; type: 'market' | 'limit' } | { kind: 'size' } | { kind: 'flatten' };

type KeyEvent = Pick<KeyboardEvent, 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'repeat' | 'defaultPrevented' | 'target'>;

/** Whether the desk's single keys are off for this press: turned off, typing, a dialog open, a modifier held, or already handled. */
const keysOff = (e: KeyEvent, doc: Document | null) =>
  !currentPreferences().deskKeys ||
  e.defaultPrevented ||
  e.repeat ||
  e.altKey ||
  e.ctrlKey ||
  e.metaKey ||
  typing(e.target) ||
  dialogOpen(e.target, doc);

/** The desk's Settings key: the comma, as the app's own settings shortcut is on most desktops (with no modifier here). */
export function useSettingsKey(open: () => void): void {
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => {
    if (e.key !== ',' || keysOff(e, document)) return;
    e.preventDefault();
    open();
  });
}

/** Ctrl or ⌘ with K, the search key the app's main menu names ("Search markets, Ctrl K"); not with Option or Shift. */
const isSearchChord = (e: KeyEvent & Pick<KeyboardEvent, 'key'>) =>
  (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';

/**
 * The desk's Search key: / alone, or Ctrl or ⌘ with K, puts focus in its market search, the chart's where the
 * layout shows one (its list opens), else the first panel's on screen. It listens first (capture), so on the desk it is
 * the desk's search the key opens, not the app bar's that listens on the same window (and is drawn only inside the
 * closed main menu here). Typed inside a field / is a slash, while Ctrl or ⌘ K still moves to the search; with a dialog
 * open, or none on the desk, it does nothing.
 */
export function useSearchKey(room: RefObject<HTMLElement | null>): void {
  useEventListener<KeyboardEvent>(
    typeof window === 'undefined' ? null : window,
    'keydown',
    (e) => {
      const chord = isSearchChord(e);
      if (chord ? e.defaultPrevented || e.repeat || dialogOpen(e.target, document) : e.key !== '/' || keysOff(e, document)) return;
      const shown = (selector: string) =>
        [...(room.current?.querySelectorAll<HTMLInputElement>(selector) ?? [])].find((el) => el.getClientRects().length > 0);
      const field = shown('input.chart-symbol') ?? shown('.pd-panel-search input');
      if (!field) return;
      e.preventDefault();
      field.focus();
    },
    true,
  );
}

/** Ctrl or ⌘ with / opens the keyboard shortcuts, and closes them again; not while typing. */
export function useShortcutsKey(shown: boolean, show: (open: boolean) => void): void {
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => {
    if (e.key !== '/' || !(e.metaKey || e.ctrlKey) || e.altKey || e.defaultPrevented || e.repeat || typing(e.target)) return;
    if (!shown && dialogOpen(e.target, document)) return;
    e.preventDefault();
    show(!shown);
  });
}

/** The trading key this press is, or null when it is none or keys are off (typing, a dialog open, a modifier held). */
function tradingKeyOf(e: KeyEvent, doc: Document | null = typeof document === 'undefined' ? null : document): TradingKey | null {
  if (keysOff(e, doc)) return null;
  switch (e.code) {
    case 'KeyB':
      return { kind: 'trade', side: 'buy', type: e.shiftKey ? 'limit' : 'market' };
    case 'KeyS':
      return { kind: 'trade', side: 'sell', type: e.shiftKey ? 'limit' : 'market' };
    case 'KeyQ':
      return e.shiftKey ? { kind: 'size' } : null;
    case 'KeyF':
      return e.shiftKey ? null : { kind: 'flatten' };
    default:
      return null;
  }
}

/** A key pressed on the desk: what it does, through the desk's keys. Returns whether it was a trading key. */
function pressTradingKey(e: KeyboardEvent, keys: DeskKeys): boolean {
  const key = tradingKeyOf(e);
  if (!key) return false;
  e.preventDefault();
  if (key.kind === 'trade') keys.trade(key.side, key.type);
  else if (key.kind === 'size') keys.focusSize();
  else keys.holdFlatten();
  return true;
}

/** Letting go of F lets go of the flatten hold, wherever focus has gone since. */
function releaseTradingKey(e: Pick<KeyboardEvent, 'code'>, keys: DeskKeys): void {
  if (e.code === 'KeyF') keys.letGoFlatten();
}

const typing = (target: EventTarget | null) =>
  typeof HTMLElement !== 'undefined' &&
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** The floating order ticket is a dialog the trading keys work beside, as they do beside a docked one. */
const DIALOG = 'dialog[open], [role="dialog"]:not([data-trading-keys]), [role="alertdialog"]';

/** A dialog node that is open and shown on screen (never a closed <dialog> or a hidden/inert wrapper kept mounted). */
const isShownDialog = (el: Element) =>
  !(el.tagName === 'DIALOG' && !el.hasAttribute('open')) && el.closest('[hidden], [aria-hidden="true"], [inert]') === null;

/** Whether a dialog is open over the desk (the floating ticket aside): the desk's own keys, the layouts' too, wait for it. */
export const dialogOpen = (target: EventTarget | null, doc: Document | null) => {
  const hit = typeof Element !== 'undefined' && target instanceof Element ? target.closest(DIALOG) : null;
  if (hit !== null && isShownDialog(hit)) return true;
  if (doc === null) return false;
  for (const node of doc.querySelectorAll(DIALOG)) if (isShownDialog(node)) return true;
  return false;
};

/** The trading keys on this window, while the desk is on screen; leaving the window lets go of the flatten hold. */
export function useTradingKeys(keys: DeskKeys): void {
  const win = typeof window === 'undefined' ? null : window;
  useEventListener<KeyboardEvent>(win, 'keydown', (e) => void pressTradingKey(e, keys));
  useEventListener<KeyboardEvent>(win, 'keyup', (e) => releaseTradingKey(e, keys));
  useEventListener(win, 'blur', () => keys.letGoFlatten());
}
