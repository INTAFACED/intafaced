/** The small card beside a market in a list. */
import { dayOf } from '../../../base/day';
import { NyMark } from '../../../base/day-words';
import { createPortal } from 'react-dom';
import type { MarketId } from '../../../plug';
import { Spark, useBars } from '../chart';
import { called, compact, Pair, pct, price, State, tone, useMarket, useQuote, val } from '../core';

/** Drawn on the desk itself, not in the list's box: every box is a layer of
 * its own, and the chart beside it would be painted over the card. */
export function MarketPeek({ id, x, y, root }: { id: MarketId; x: number; y: number; root: Element }) {
  const m = useMarket(id),
    s = useQuote(id),
    q = val(s),
    { move, closed } = dayOf(q),
    [daily] = useBars(id, '1h');
  const bars = val(daily)?.slice(-25);
  if (!m) return null;
  return createPortal(
    <div role="tooltip" className="marketPeek" style={{ top: y, left: x }}>
      <Pair name={<b>{called(id)}</b>}>
        <b>{price(q?.mark, m)}</b> <span className={tone(move, 'percent')}>{pct(move)}</span>
        <NyMark closed={closed} />
      </Pair>
      <div className="peekCurve">{bars?.length ? <Spark points={bars} fill marker /> : <State of={daily} />}</div>
      {q?.low24h && q.high24h && (
        <Pair name="24h range">
          {price(q.low24h, m)} – {price(q.high24h, m)}
        </Pair>
      )}
      <Pair name="24h volume">
        <span data-open>{compact(q?.volume24h)}</span> <State of={s} />
      </Pair>
    </div>,
    root,
  );
}
