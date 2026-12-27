import { createContext, useContext, useLayoutEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cmp, toStep } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { aheadAt, atExit, atStop } from '../../../base/exits';
import { noStopStatus } from '../../../base/stop-words.ts';
import type { Draft, Market, Position } from '../../../plug';
import { base, cash, makes, price, tone, usePlug, useShell, useStored } from '../core';
import { nudge } from '../look/number';
import { coverage, lessAtStop, movable } from '../protection';
import { stopPrice } from './plan';
import { cap, ENTER } from '../../../base/keys';

type Move = { row: Position; price: string; order: string[] };
const StopContext = createContext<{ move: Move | null; set: (m: Move | null) => void }>({ move: null, set: () => {} });
export function MovingStop({ children }: { children: ReactNode }) {
  const [move, set] = useState<Move | null>(null);
  return <StopContext.Provider value={{ move, set }}>{children}</StopContext.Provider>;
}
export const useStopMove = () => useContext(StopContext);
const edit = (move: Move): Draft => ({ do: 'protect', market: move.row.market, stop: move.price, target: 'keep' });
const onSide = (r: Position, v: string) => cmp(v, '0') > 0 && cmp(v, r.mark) === (r.side === 'long' ? -1 : 1);

export function useStopKeys(rows: Position[] | undefined, fresh: boolean) {
  const { move, set } = useStopMove(),
    p = usePlug(),
    { review, tell } = useShell(),
    [enabled] = useStored('keys-enabled', true);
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
  const check = current ? p.preview(edit(move!)) : null;
  const problem = check?.problems.find((i) => i.weight === 'stops')?.words;
  const after = atStop(check);
  const more = move && row && check && lessAtStop(row, move.price, check.ifStop);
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
    const key = e.key.toLowerCase();
    if (!move && (key !== 's' || e.shiftKey)) return;
    if (move && key === 'tab') {
      set(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (key === 'escape') {
      set(null);
      return;
    }
    if (!m || !ready || !rows || el.closest('.ledger')?.querySelector('.keepHead')) return;
    if (!move) {
      const at = movable(r);
      if (!at && !coverage(r).none) {
        tell('Check ' + base(r.market) + ' exits before moving the stop.', true);
        return;
      }
      el.closest('tr')?.focus({ preventScroll: true });
      set({ row: r, price: at ?? stopPrice(m, r.mark, r.side), order: rows.map((row) => row.market) });
      return;
    }
    if (!current || row !== r) return;
    if (key === 'enter' && !e.repeat) {
      if (!problem && after != null && onSide(r, move.price) && !(coverage(r).full && move.price === coverage(r).trigger)) {
        review(edit(move));
        set(null);
      }
      return;
    }
    const by = key === 'arrowup' || key === 'arrowright' ? 1 : key === 'arrowdown' || key === 'arrowleft' ? -1 : 0;
    if (!by && key !== 'e') return;
    const raw = by ? nudge(move.price, m.priceStep(move.price), by * (e.shiftKey ? 10 : 1)) : r.breakEven;
    if (!raw || !onSide(r, raw)) {
      if (!by) tell('Break-even is unavailable on the stop side of the mark.', true);
      return;
    }
    const next = toStep(raw, m.priceStep(raw), 'half-up');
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
              <kbd>E</kbd> Break-even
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
  return { move, keys, result, status, ready, clear: () => set(null) };
}
