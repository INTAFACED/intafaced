/** Stands where the order book is. Nobody recorded a book, so here is what the position itself is worth at each price: plain sums, and nothing made up. */
import { useMemo, useRef, type CSSProperties } from 'react';
import { cmp, div, sub, toPixel } from '../../../base/dec';
import type { Market, Position } from '../../../plug';
import { useBox } from '../chart';
import { cash, pct, price, tone, useFeed, usePlug, val } from '../core';
import { Head } from '../look';
import { useFinish, whole } from '../look/finish';
import { useRecorded } from './now';
import { rungs, type Rung } from './steps';

function Row({
  of: one,
  r,
  m,
  most,
  pick,
}: {
  of: Rung;
  r: Position;
  m: Market;
  most: number;
  pick?: ((price: string) => void) | undefined;
}) {
  const move = cmp(r.mark, '0') > 0 ? div(sub(one.price, r.mark), r.mark, 'half-up') : null,
    said = (
      <>
        <i style={{ width: `${Math.min(100, (Math.abs(toPixel(one.profit)) / (most || 1)) * 100)}%` }} />
        <span className={one.ends ? 'ends' : undefined}>{price(one.price, m)}</span>
        <span className="muted">{one.ends ? 'Liquidation' : pct(move, 2)}</span>
        <span className={tone(one.profit)}>{cash(one.profit, true)}</span>
      </>
    );
  const kind = `level ${cmp(one.profit, '0') < 0 ? 'loses' : 'gains'}`;
  return pick ? (
    <button type="button" className={kind} title={`Set the stop at ${price(one.price, m)}`} onClick={() => pick(one.price)}>
      {said}
    </button>
  ) : (
    <div className={kind}>{said}</div>
  );
}
export function Rungs({ m }: { m: Market }) {
  const r = val(useFeed(usePlug().positions))?.find((x) => x.market === m.id),
    now = useRecorded(),
    ref = useRef<HTMLDivElement>(null),
    { h } = useBox(ref, undefined, 'laid out'),
    L = useFinish().level;
  const room = Math.max(0, h - 32),
    count = Math.max(4, Math.min(64, Math.floor(room / (h < 700 ? L : L + 4)))),
    all = useMemo(() => (r && h ? rungs(r, count, m.priceStep(r.mark)) : null), [r, h, count, m]);
  const lines = all ? all.above.length + all.below.length : 1,
    most = all ? Math.max(...[...all.above, ...all.below].map((x) => Math.abs(toPixel(x.profit)))) : 1,
    // Only where a stop can stand: between now and the price that ends it.
    stops = (x: Rung): boolean => !x.ends && !!r && (r.side === 'long' ? cmp(x.price, r.mark) < 0 : cmp(x.price, r.mark) > 0),
    row = (x: Rung) => <Row key={x.price} of={x} r={r!} m={m} most={most} pick={stops(x) ? now?.askStop : undefined} />;
  return (
    <section className="panel book rungs">
      <Head name="At each price" />
      <div className="level labels">
        Price<span>From now</span>
        <span>Unrealized PnL</span>
      </div>
      <div className="ladder" ref={ref} style={{ '--level': `${whole(Math.max(L - 1, room / Math.max(1, lines)))}px` } as CSSProperties}>
        {r && all ? (
          <div className="stairs">
            {all.above.map(row)}
            <div className="mid">
              <b>{price(r.mark, m)}</b>
              <small className={tone(r.profit)}>{cash(r.profit, true)}</small>
            </div>
            {all.below.map(row)}
          </div>
        ) : r ? null : (
          <div className="pending">No {m.base} position in this hour</div>
        )}
      </div>
    </section>
  );
}
