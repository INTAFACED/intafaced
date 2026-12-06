/**
 * The perp desk's trading keys (the redesign's Trading shortcuts), by default: B buys and S sells at market, Shift+B buys
 * a limit at the ask, Shift+S sells a limit at the bid, Shift+Q puts focus on the size field, F starts the flatten hold,
 * and the comma opens Settings. A person can change each (desk-keys.ts, kept with the account).
 * B, S and F act on the market of the chart, ladder or asset panel last pointed at or focused, else the desk's (the frame
 * passes it in): F closes and cancels open on that market alone, never the whole account as the Flatten button does.
 * Each only fills the ticket and opens its review, or starts the same 0.65 s hold as the Flatten button, which letting go
 * of its key ends: no key sends an order. Keys do nothing while focus is in a text field or a dialog is open, nor with Ctrl
 * or ⌘ held (the browser's own keys), nor at all once the person turns the desk's keys off (Settings → Display, or
 * Keyboard shortcuts: the account's `deskKeys`, WCAG 2.1.4).
 */
import { useRef, type RefObject } from 'react';
import type { DeskKeys as DeskKeyHandles } from '../futures/VenueFuturesDesk';
import { useEventListener } from '../../../shared/outside';
import { dialogOpen, keyActionOf, keysBlocked, typing, useBoundKeys, type DeskKeyAction, type DeskKeys } from './desk-keys';

export type TradingKey = { kind: 'trade'; side: 'buy' | 'sell'; type: 'market' | 'limit' } | { kind: 'size' } | { kind: 'flatten' };

const TRADING: Partial<Record<DeskKeyAction, TradingKey>> = {
  buyMarket: { kind: 'trade', side: 'buy', type: 'market' },
  sellMarket: { kind: 'trade', side: 'sell', type: 'market' },
  buyLimit: { kind: 'trade', side: 'buy', type: 'limit' },
  sellLimit: { kind: 'trade', side: 'sell', type: 'limit' },
  focusSize: { kind: 'size' },
  flatten: { kind: 'flatten' },
};

/** The desk's Settings key (the comma unless the person changed it): opens Settings. */
export function useSettingsKey(open: () => void, keys: DeskKeys | undefined = undefined): void {
  const own = useBoundKeys();
  const bound = keys ?? own;
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => {
    if (keyActionOf(e, bound, document) !== 'settings') return;
    e.preventDefault();
    open();
  });
}

/** Whether Ctrl or ⌘ K may move to the search: the keys on, not handled already, and no dialog open (from a field too). */
const deskKeysOnNow = (e: KeyEvent) => !keysBlocked({ ...e, ctrlKey: false, metaKey: false, target: null }, document);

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
      if (chord ? e.repeat || !deskKeysOnNow(e) : e.key !== '/' || e.repeat || e.altKey || keysBlocked(e, document)) return;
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

/** The trading key this press is, or null when it is none or keys are off (typing, a dialog open, Ctrl or ⌘ held). */
function tradingKeyOf(e: KeyEvent, keys: DeskKeys | undefined): TradingKey | null {
  const action = keyActionOf(e, keys);
  return action ? (TRADING[action] ?? null) : null;
}

type KeyEvent = Parameters<typeof keyActionOf>[0];

/**
 * The trading keys on this window, while the desk is on screen. Letting go of the key that started the flatten hold
 * lets go of it, by its code alone (Shift may come up first), even with the keys switched off or changed mid-hold;
 * leaving the window lets go too.
 */
export function useTradingKeys(handles: DeskKeyHandles, keys: DeskKeys | undefined = undefined): void {
  const own = useBoundKeys();
  const bound = keys ?? own;
  const win = typeof window === 'undefined' ? null : window;
  const holding = useRef<string | null>(null);
  useEventListener<KeyboardEvent>(win, 'keydown', (e) => {
    const key = tradingKeyOf(e, bound);
    if (!key) return;
    e.preventDefault();
    if (key.kind === 'trade') handles.trade(key.side, key.type);
    else if (key.kind === 'size') handles.focusSize();
    else {
      holding.current = e.code;
      handles.holdFlatten();
    }
  });
  useEventListener<KeyboardEvent>(win, 'keyup', (e) => {
    if (holding.current === null || e.code !== holding.current) return;
    holding.current = null;
    handles.letGoFlatten();
  });
  useEventListener(win, 'blur', () => {
    holding.current = null;
    handles.letGoFlatten();
  });
}
