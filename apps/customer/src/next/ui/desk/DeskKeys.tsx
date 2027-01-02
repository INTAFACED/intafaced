// The live shortcuts must be ready before the first key. The guide and editor load only when asked for.
import { useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DeskEntry } from '../../base/desk-entry';
import { base, useFeed, usePlug, useShelf, useShell, useStored, val } from './core';
import { begins, chartInFocus } from './chart-focus';
import { useStopMove } from './parts/StopKeys';
import { useVisits } from './parts/TakeOver';
import { toEntry } from '../../base/to-entry.ts';
import { defaults, keysOf, shortcut } from './shortcuts';

/** Something lies over the desk, also while its files are still on their way: then no key belongs to the desk. */
const OVER = '.summit dialog[open], .summit .workArea[data-shut], .summit :popover-open, .summit [role=menu]';
/** Keys after which somebody types an amount, a price or a leverage at once. */
const AMOUNTS = new Set(['Move stop', 'Ladder', 'Leverage and margin', 'Edit margin', 'Withdraw', 'Send']);
function editing(e: KeyboardEvent) {
  return (
    e.repeat ||
    e.defaultPrevented ||
    e.isComposing ||
    !!document.querySelector(OVER) ||
    (e.target instanceof Element && !!e.target.closest('input,textarea,select,[contenteditable=true],[role=listbox]'))
  );
}
/**
 * The market of that chart, for as long as it has the keyboard. The button that names it can take the keyboard without changing what it says, and so
 * can a window over the desk, where no key belongs to the desk until it is gone.
 */
function useChartInFocus(market: string, button: RefObject<HTMLButtonElement | null>) {
  const [id, set] = useState<string | null>(null);
  useLayoutEffect(() => {
    // A chart also takes another market, or leaves the desk, without a word from the focus.
    const changes = new MutationObserver(changed),
      desk = document.querySelector('.summit .workArea'),
      wakes = new MutationObserver(changed);
    if (desk) wakes.observe(desk, { attributeFilter: ['data-shut'] });
    function look() {
      const chart = chartInFocus();
      changes.disconnect();
      if (chart)
        for (let at = document.activeElement; at; at = at.parentElement)
          changes.observe(at, { childList: true, attributeFilter: ['data-market'] });
      set(chart?.dataset.market ?? null);
    }
    function changed() {
      if (!desk?.hasAttribute('data-shut') && (!button.current || document.activeElement !== button.current)) look();
    }
    const moved = (e: FocusEvent) => {
      // On its way to another place, which says so itself.
      if (e.type === 'focusin' || !e.relatedTarget) changed();
    };
    look();
    document.addEventListener('focusin', moved);
    document.addEventListener('focusout', moved);
    return () => {
      changes.disconnect();
      wakes.disconnect();
      document.removeEventListener('focusin', moved);
      document.removeEventListener('focusout', moved);
    };
  }, [market, button]);
  return id;
}
/** The keys as another tab left them, at once: one that was turned off or changed there does nothing here, and the next change here keeps it. */
function useOtherTabs() {
  const on = useShelf('keys-enabled', true),
    keys = useShelf('keys', defaults);
  useEffect(() => {
    const look = () => [on, keys].forEach((one) => (one as { look?(): unknown }).look?.());
    look();
    window.addEventListener('storage', look);
    return () => window.removeEventListener('storage', look);
  }, [on, keys]);
}
export function DeskKeys() {
  useOtherTabs();
  const { market, review, popup, prepare, tell, go, connected } = useShell(),
    p = usePlug(),
    positions = useFeed(p.positions),
    visits = useVisits();
  const [enabled] = useStored('keys-enabled', true),
    [saved] = useStored('keys', defaults),
    keys = keysOf(saved),
    { takers } = useStopMove();
  const timer = useRef<number | null>(null),
    [holding, set] = useState<string | null>(null);
  /** Until then a digit is the start of an amount, whose field is on its way or was refused. It never becomes the size of an order. */
  const amountUntil = useRef(0);
  const button = useRef<HTMLButtonElement>(null),
    chart = useChartInFocus(market, button),
    named = chart ?? market;
  const stop = useCallback(() => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    set(null);
  }, []);
  const start = useCallback(
    (id: string) => {
      const has = val(p.positions.read())?.some((r) => r.market === id);
      if (p.mode === 'watching' || !has || timer.current != null || document.querySelector(OVER)) return;
      set(id);
      timer.current = window.setTimeout(() => {
        stop();
        if (!document.hidden && !document.querySelector(OVER))
          review({ do: 'close', market: id, share: '1', kind: 'market', orders: 'cancel' });
      }, 650);
    },
    [p, review, stop],
  );
  // The keys, the market and the positions are read when a key is pressed.
  const down = useEffectEvent((e: KeyboardEvent) => {
    // What is typed on a selected chart is the chart's (`chart/Typed.tsx`), and never an order or its size.
    if (editing(e) || !enabled || (begins(e) && chartInFocus())) return;
    const chord = shortcut(e),
      action = chord && Object.keys(keys).find((k) => keys[k] === chord);
    if (!action || (action !== 'Shortcuts' && (e.ctrlKey || e.altKey || e.metaKey))) return;
    const id = button.current && document.activeElement === button.current ? named : (chartInFocus()?.dataset.market ?? market);
    e.preventDefault();
    if (action.startsWith('Size ') && e.timeStamp < amountUntil.current) return;
    amountUntil.current = AMOUNTS.has(action) ? e.timeStamp + 1_500 : 0;
    if (action === 'Close market') {
      start(id);
      return;
    }
    if (action === 'Settings' || action === 'Shortcuts') {
      popup(action === 'Settings' ? 'settings' : 'keys');
      return;
    }
    if (timer.current != null || p.mode === 'watching') return;
    if (action === 'Close all') {
      review({ do: 'close all' });
      return;
    }
    if (action === 'All stops to entry') {
      const all = val(p.positions.read());
      if (all?.length) review(toEntry(all.map((r) => r.market)));
      else tell(all ? 'No open positions.' : 'Your positions can’t be read right now.', true);
      return;
    }
    if (action === 'Cancel all orders' || action === 'Cancel market orders') {
      const here = action === 'Cancel market orders' ? { market: id } : {},
        open = val(p.orders.read());
      // A list that isn't read yet is no empty one: the review reads it again and says what goes.
      if (open && !open.some((o) => !here.market || o.market === id)) tell(`No open ${here.market ? base(id) + ' ' : ''}orders.`, true);
      else review({ do: 'cancel', orders: 'all', ...here });
      return;
    }
    if (action === 'Withdraw' || action === 'Send') {
      if (connected && !visits) go('money', undefined, action === 'Send' ? 'send' : 'withdraw');
      return;
    }
    if (action === 'Edit margin') {
      const position = val(p.positions.read())?.find((r) => r.market === id);
      if (!position) tell('No open ' + base(id) + ' position.', true);
      else if (position.marginMode !== 'isolated') tell(base(id) + ' uses cross margin. Only isolated margin is added or removed.', true);
      else popup({ margin: position });
      return;
    }
    if (action === 'Close half' || action === 'Reverse position') {
      if (!val(p.positions.read())?.some((r) => r.market === id)) return;
      review(action === 'Close half' ? { do: 'close', share: '0.5', kind: 'market', market: id } : { do: 'flip', market: id });
      return;
    }
    if (action === 'Move stop' || action === 'Stop to entry with fees') {
      const position = val(p.positions.read())?.find((r) => r.market === id),
        to = action === 'Move stop' ? 'stop' : 'entry';
      if (!position) tell('No open ' + base(id) + ' position.', true);
      // Where no list of positions stands on the desk, the window for its exits has the same review behind it.
      else if (![...takers].some((take) => take(id, to)))
        popup({ edit: position, ...(to === 'entry' && position.breakEven ? { stop: position.breakEven } : {}) });
      return;
    }
    prepare({ action, market: id });
  });
  const keyMap = JSON.stringify(keys);
  const entry = useContext(DeskEntry);
  const arrive = useEffectEvent(() => {
    const action = entry?.take(keys);
    if (action && enabled && p.mode !== 'watching' && !document.querySelector('.summit .workArea[data-shut]')) {
      prepare({ action, market });
    }
  });
  useLayoutEffect(() => arrive(), [entry]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => down(e);
    function release(e: KeyboardEvent) {
      if (!e.repeat) stop();
    }
    window.addEventListener('keydown', press);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      window.removeEventListener('keydown', press);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
      stop();
    };
    // Another market, other keys or a switch lets go of a key that is held.
  }, [market, keyMap, enabled, start, stop, popup, prepare]);
  // Which of the two has the keyboard is always in sight (`chart/chart.css`).
  const order = enabled && p.mode !== 'watching' && !chart;
  useLayoutEffect(() => {
    const area = document.querySelector('.summit .workArea');
    area?.toggleAttribute('data-order-keys', order);
    return () => area?.removeAttribute('data-order-keys');
  }, [order]);
  const key = enabled && !(chart && /^(Shift\+)?[\p{L}\p{N}]$/u.test(keys['Close market']!)) ? keys['Close market'] : '';
  if (p.mode === 'watching' || (!holding && !val(positions)?.some((r) => r.market === named))) return null;
  return (
    <button
      ref={button}
      className={'dangerAction ' + (holding ? 'holding warn' : '')}
      onPointerDown={(e) => {
        if (e.button === 0) start(named);
      }}
      onMouseDown={(e) => {
        // A press leaves the keyboard in the chart, so that the next one means the same market.
        if (chart) e.preventDefault();
      }}
      onPointerCancel={stop}
      onPointerUp={stop}
      onPointerLeave={stop}
      onClick={(e) => {
        if (!e.detail) review({ do: 'close', market: named, share: '1', kind: 'market', orders: 'cancel' });
      }}
    >
      {holding ? 'Release to cancel' : (key ? 'Hold ' + key : 'Hold') + ' to review closing ' + base(named)}
    </button>
  );
}
