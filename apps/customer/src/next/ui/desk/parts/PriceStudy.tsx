import { useEffect, useMemo, useState, type FocusEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Dec, Market, Side } from '../../../plug';
import { ifClosed } from '../../../base/at-price';
import { abs, cmp, div, sub } from '../../../base/dec';
import { cap } from '../../../base/command/words';
import { boxOf, roomOf } from '../../../base/size';
import { metNoun } from '../../../base/stop-words';
import { useBars } from '../chart';
import { cash, gets, makes, Pair, pct, price, State, tone, useFeed, usePlug, val } from '../core';

/** Compare the proposed stop distance to moves from the open of completed
 * daily candles. No intraday extrapolation and no money inferred from a bar. */
export function StopHistory({ m, anchor, stop, side }: { m: Market; anchor: Dec; stop: Dec; side: Side }) {
  const [daily] = useBars(m.id, '1d');
  const distance = cmp(anchor, '0') > 0 ? div(abs(sub(anchor, stop)), anchor, 'half-up') : null;
  const days = useMemo(
    () =>
      val(daily)
        ?.filter((c) => c.o > 0 && c.l > 0 && c.h >= c.o && c.l <= c.o && c.t + 86400000 <= Date.now())
        .slice(-90),
    [daily],
  );
  if (!distance || !days?.length) return <>With a stop</>;
  const down = side === 'long';
  const hits = days.filter((c) => (down ? 1 - c.l / c.o : c.h / c.o - 1) >= +distance).length;
  const detail =
    m.base +
    ' moved ' +
    (down ? 'down' : 'up') +
    ' at least ' +
    pct(distance, 2, false) +
    ' from the daily open on ' +
    hits +
    ' of the last ' +
    days.length +
    ' completed days.';
  return (
    <span aria-label={detail} title={detail}>
      {m.base} {down ? 'fell' : 'rose'} at least {pct(distance, 1, false)} on {hits} of {days.length} days
      {daily.is === 'old' && days.at(-1)!.t + 2 * 86400000 <= Date.now() && (
        <>
          {' '}
          · <State of={daily} />
        </>
      )}
    </span>
  );
}

type Point = { x: number; y: number; price: Dec; root: Element };
export function usePricePoint() {
  const [point, set] = useState<Point | null>(null);
  function show(e: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-price]') : null;
    const root = el?.closest('.summit');
    if (!el?.dataset.price || !root) {
      set(null);
      return;
    }
    const rect = boxOf(el),
      room = roomOf(el.ownerDocument.defaultView ?? window);
    const x = rect.left > 250 ? rect.left - 240 : Math.min(rect.right + 10, room.w - 240);
    const y = Math.min(room.h - 175, Math.max(8, rect.top - 55));
    const price = el.dataset.price;
    set((last) => (last?.price === price && last.x === x && last.y === y && last.root === root ? last : { price, x, y, root }));
  }
  const clear = () => set(null);
  useEffect(() => {
    if (!point) return;
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') clear();
    }
    window.addEventListener('keydown', escape);
    window.addEventListener('resize', clear);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('resize', clear);
    };
  }, [point]);
  return { point, show, clear };
}
/** Drawn on the desk itself, as `MarketPeek` is: every box is a layer of its own, and a fixed place in it counts from the box's corner.
 * Not a popover: an open one means that something lies over the desk, and then its keys are off. */
export function PriceStudy({ point, m }: { point: Point; m: Market }) {
  const p = usePlug(),
    account = useFeed(p.account),
    positions = useFeed(p.positions);
  if (
    account.is !== 'known' ||
    positions.is !== 'known' ||
    !positions.value.some((r) => r.market === m.id && r.guardsRead !== 'old' && r.guardsRead !== 'unknown')
  )
    return null;
  const result = p.whatIf({ [m.id]: point.price }),
    r = result.positions.find((x) => x.market === m.id);
  return createPortal(
    <div role="tooltip" className="priceStudy" style={{ left: point.x, top: point.y }}>
      <Pair
        name={
          <b>
            {m.base} at {price(point.price, m)}
          </b>
        }
      >
        {r?.ends ? cap(metNoun(r.ends)) : 'If reached'}
      </Pair>
      {result.unsure && <p className="warn">A liquidation can’t be ruled out</p>}
      {r && (
        <Pair name="Est. PnL">
          <span className={tone(ifClosed(r))}>{makes(ifClosed(r))}</span>
        </Pair>
      )}
      <Pair name="Equity">{cash(result.equity)}</Pair>
      <Pair name="Available">{gets(result.free)}</Pair>
      <Pair name="Unrealized PnL">
        <span className={tone(result.openProfit)}>{cash(result.openProfit, true)}</span>
      </Pair>
    </div>,
    point.root,
  );
}
