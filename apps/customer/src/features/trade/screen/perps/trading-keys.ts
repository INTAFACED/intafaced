import { useRef, type RefObject } from 'react';
import type { DeskKeys as DeskKeyHandles } from '../futures/VenueFuturesDesk';
import { useEventListener } from '../../../../shared/outside';
import { dialogOpen, keyActionOf, keysBlocked, typing, useBoundKeys, type DeskKeyAction, type DeskKeys } from './desk-keys';

type TradingKey = { kind: 'trade'; side: 'buy' | 'sell'; type: 'market' | 'limit' } | { kind: 'size' } | { kind: 'flatten' };

const TRADING: Partial<Record<DeskKeyAction, TradingKey>> = {
  buyMarket: { kind: 'trade', side: 'buy', type: 'market' },
  sellMarket: { kind: 'trade', side: 'sell', type: 'market' },
  buyLimit: { kind: 'trade', side: 'buy', type: 'limit' },
  sellLimit: { kind: 'trade', side: 'sell', type: 'limit' },
  focusSize: { kind: 'size' },
  flatten: { kind: 'flatten' },
};

export function useSettingsKey(open: () => void, keys: DeskKeys | undefined = undefined): void {
  const own = useBoundKeys();
  const bound = keys ?? own;
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => {
    if (keyActionOf(e, bound, document) !== 'settings') return;
    e.preventDefault();
    open();
  });
}

const deskKeysOnNow = (e: KeyEvent) => !keysBlocked({ ...e, ctrlKey: false, metaKey: false, target: null }, document);

const isSearchChord = (e: KeyEvent & Pick<KeyboardEvent, 'key'>) =>
  (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';

export function focusSearch(room: HTMLElement | null): boolean {
  const shown = (selector: string) =>
    [...(room?.querySelectorAll<HTMLInputElement>(selector) ?? [])].find((el) => el.getClientRects().length > 0);
  const field = shown('input.chart-symbol') ?? shown('.pd-panel-search input');
  field?.focus();
  return field !== undefined;
}

export function useSearchKey(room: RefObject<HTMLElement | null>): void {
  useEventListener<KeyboardEvent>(
    typeof window === 'undefined' ? null : window,
    'keydown',
    (e) => {
      const chord = isSearchChord(e);
      if (chord ? e.repeat || !deskKeysOnNow(e) : e.key !== '/' || e.repeat || e.altKey || keysBlocked(e, document)) return;
      if (focusSearch(room.current)) e.preventDefault();
    },
    true,
  );
}

export function useShortcutsKey(shown: boolean, show: (open: boolean) => void): void {
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => {
    if (e.key !== '/' || !(e.metaKey || e.ctrlKey) || e.altKey || e.defaultPrevented || e.repeat || typing(e.target)) return;
    if (!shown && dialogOpen(e.target, document)) return;
    e.preventDefault();
    show(!shown);
  });
}

function tradingKeyOf(e: KeyEvent, keys: DeskKeys | undefined): TradingKey | null {
  const action = keyActionOf(e, keys);
  return action ? (TRADING[action] ?? null) : null;
}

type KeyEvent = Parameters<typeof keyActionOf>[0];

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
