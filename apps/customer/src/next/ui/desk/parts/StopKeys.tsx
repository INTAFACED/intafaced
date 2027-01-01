import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { cmp, toStep } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { aheadAt, atExit, atStop } from '../../../base/exits';
import { noStopStatus } from '../../../base/stop-words.ts';
import { pulledTo } from '../../../base/trail.ts';
import type { Draft, Market, Position } from '../../../plug';
import { base, cash, makes, price, tone, usePlug, useShell, useStored, val } from '../core';
import { nudge } from '../look/number';
import { heldByUs } from '../../../base/cover';
import { coverage, lessAtStop, movable } from '../protection';
import { stopPrice } from './plan';
import { cap, ENTER } from '../../../base/keys';
import { defaults, keysOf, shortcut } from '../shortcuts';

type Move = {
  row: Position;
  price: string;
  order: string[];
  /** Picked up from anywhere on the desk: where the keyboard was, to give it back. */ back?: Element | null;
};
/** Takes the stop of this market in hand, where it stands or at the entry with fees. False: this list doesn't show it. */
type Taker = (market: string, to: 'stop' | 'entry') => boolean;
const StopContext = createContext<{ move: Move | null; set: (m: Move | null) => void; takers: Set<Taker> }>({
  move: null,
  set: () => {},
  takers: new Set(),
});
export function MovingStop({ children }: { children: ReactNode }) {
  const [move, set] = useState<Move | null>(null),
    [takers] = useState(() => new Set<Taker>());
  return <StopContext.Provider value={{ move, set, takers }}>{children}</StopContext.Provider>;
}
export const useStopMove = () => useContext(StopContext);
const edit = ({ row, price: to }: Move): Draft => pulledTo(row, to);
const onSide = (r: Position, v: string) => cmp(v, '0') > 0 && cmp(v, r.mark) === (r.side === 'long' ? -1 : 1);

const NOT_EVEN = 'The price isn’t past your entry with fees yet, so a stop there would fire at once.';
const FEES_UNREAD = 'What this trade has cost isn’t read yet, so its entry with fees isn’t known.';
/** The entry with every fee of the trade in it, on a step of the market. Null: not known, or a stop there would fire at once. */
function entryOf(r: Position, m: Market): string | null {
  if (!r.breakEven || !onSide(r, r.breakEven)) return null;
  const at = toStep(r.breakEven, m.priceStep(r.breakEven), r.side === 'long' ? 'ceil' : 'floor');
  return onSide(r, at) ? at : null;
}

export function useStopKeys(rows: Position[] | undefined, fresh: boolean, panel: RefObject<HTMLElement | null>) {
  const { move, set, takers } = useStopMove(),
    p = usePlug(),
    { review, tell } = useShell(),
    [enabled] = useStored('keys-enabled', true),
    [saved] = useStored('keys', defaults),
    mine = keysOf(saved);
  const row = rows?.find((r) => r.market === move?.row.market);
  const ready = enabled && fresh && p.mode !== 'watching';
  const current =
    move &&
    row &&
    ready &&
    row.openedAt === move.row.openedAt &&
    row.side === move.row.side &&
    row.size === move.row.size &&
    movable(row) === movable(move.row) &&
    row.guardsRead !== 'old' &&
    row.guardsRead !== 'unknown';
  useLayoutEffect(() => {
    if (rows && move && !current) set(null);
  }, [move, current, rows, set]);
  /** In hand and not moved yet. One that follows began at a better price than the one of now, so a new one from here would be another stop. */
  const still = (r: Position, to: string) => coverage(r).full && to === coverage(r).trigger;
  const check = current
    ? p.preview(still(row, move.price) ? { do: 'protect', market: row.market, stop: 'keep', target: 'keep' } : edit(move))
    : null;
  const problem = check?.problems.find((i) => i.weight === 'stops')?.words;
  const after = atStop(check);
  const more = move && row && check && lessAtStop(row, move.price, check);
  /** `el`: its row, which has the keyboard from here on. */
  function pickUp(el: HTMLElement | null, r: Position, m: Market, to: 'stop' | 'entry', back?: Element | null) {
    const at = movable(r);
    if (!at && !coverage(r).none) {
      tell(
        heldByUs(r)
          ? `Our server holds a stop on ${base(r.market)}, and it can’t be moved here. Edit exits sets one at the exchange.`
          : 'Check ' + base(r.market) + ' exits before moving the stop.',
        true,
      );
      return;
    }
    const from = to === 'entry' ? entryOf(r, m) : (at ?? stopPrice(m, r.mark, r.side));
    if (!from) {
      tell(r.breakEven ? NOT_EVEN : FEES_UNREAD, true);
      return;
    }
    el?.focus({ preventScroll: true });
    set({ row: r, price: from, order: rows!.map((row) => row.market), ...(back === undefined ? {} : { back }) });
  }
  const take = useEffectEvent<Taker>((market, to) => {
    const r = rows?.find((one) => one.market === market),
      m = val(p.markets.read())?.find((one) => one.id === market),
      el = panel.current?.querySelector<HTMLElement>(`tr[data-market="${CSS.escape(market)}"]`);
    // A list in a window of its own, or behind another tab, has no keyboard to take.
    if (!r || !m || !el || el.ownerDocument !== document || !el.getClientRects().length) return false;
    if (panel.current!.querySelector('.keepHead')) return true;
    if (!ready) tell('Your positions aren’t read right now, so the stop stays where it is.', true);
    else {
      el.scrollIntoView({ block: 'nearest' });
      pickUp(el, r, m, to, document.activeElement);
    }
    return true;
  });
  useEffect(() => {
    const one: Taker = (market, to) => take(market, to);
    takers.add(one);
    return () => void takers.delete(one);
  }, [takers]);
  /** The row lets go of the keyboard, so that S buys and sells again. */
  const letGo = (row: HTMLElement | null) => {
    if (move?.back === undefined) return;
    if (move.back instanceof HTMLElement && move.back.isConnected && move.back !== document.body) move.back.focus({ preventScroll: true });
    else row?.blur();
  };
  function keys(e: KeyboardEvent, r: Position, m?: Market) {
    const el = e.target as HTMLElement,
      doc = el.ownerDocument;
    if (
      e.defaultPrevented ||
      e.nativeEvent.isComposing ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      el !== doc.activeElement ||
      el.closest('input,textarea,select,[contenteditable=true]') ||
      // A room somebody left stays in the page unseen, with its lists: only what is on the screen is in the way.
      [...doc.querySelectorAll('dialog[open],:popover-open,[role=menu],[role=listbox]')].some((over) => over.checkVisibility())
    )
      return;
    const key = e.key.toLowerCase(),
      chord = shortcut(e.nativeEvent),
      to = chord === 'S' || chord === mine['Move stop'] ? 'stop' : chord === mine['Stop to entry with fees'] ? 'entry' : null;
    if (!move && (!to || !chord)) return;
    if (move && key === 'tab') {
      set(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (key === 'escape') {
      set(null);
      letGo(el.closest('tr'));
      return;
    }
    if (!m || !ready || !rows || el.closest('.ledger')?.querySelector('.keepHead')) return;
    if (!move) {
      if (!e.repeat) pickUp(el.closest('tr'), r, m, to!);
      return;
    }
    if (!current || row !== r) return;
    if (key === 'enter' && !e.repeat) {
      if (!problem && after != null && onSide(r, move.price) && !still(r, move.price)) {
        review(edit(move));
        set(null);
      }
      return;
    }
    const by = key === 'arrowup' || key === 'arrowright' ? 1 : key === 'arrowdown' || key === 'arrowleft' ? -1 : 0;
    if (!by && key !== 'e') return;
    if (!by) {
      const even = entryOf(r, m);
      if (even) set({ ...move, price: even });
      else tell(r.breakEven ? NOT_EVEN : FEES_UNREAD, true);
      return;
    }
    const raw = nudge(move.price, m.priceStep(move.price), by * (e.shiftKey ? 10 : 1)),
      next = toStep(raw, m.priceStep(raw), 'half-up');
    if (onSide(r, next)) set({ ...move, price: next });
  }
  const status = move && row && (
    <>
      {problem ? (
        <small className="warn">{dollars(problem)}</small>
      ) : (
        <>
          <small>↑ ↓ Step {cap('shift')} ×10</small>
          {row.breakEven && onSide(row, row.breakEven) && (
            <small>
              <kbd>E</kbd> Entry with fees
            </small>
          )}
          {more && <small className="warn">{more.less ? cash(more.less) + ' more at risk' : 'Wider stop'}</small>}
          <small>
            <kbd>{ENTER}</kbd> Review
          </small>
        </>
      )}
      <small>
        <kbd>Esc</kbd> Cancel
      </small>
    </>
  );
  function result(r: Position, m?: Market) {
    if (!move || row !== r) return null;
    return (
      <div className="stopResult" aria-live="polite">
        <b className="warn">Stop {price(move.price, m)}</b>
        <small>If hit{aheadAt(check, 'stop') === null ? '' : ', from now'}</small>
        <small>{r.stop ? (atExit(r.stop) == null ? coverage(r).status : makes(atExit(r.stop))) : noStopStatus(r.side)}</small> →
        <b className={tone(after)}>{makes(after)}</b>
      </div>
    );
  }
  return { move, keys, result, status, ready, /** What moves it from anywhere. */ key: mine['Move stop'] || 'S', clear: () => set(null) };
}
