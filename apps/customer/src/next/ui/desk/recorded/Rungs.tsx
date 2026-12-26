/** Stands where the order book is. Nobody recorded a book, so here is what the position itself is worth at each price: plain sums, and nothing made up. */
import { useMemo, useRef, type CSSProperties } from 'react';
import { cmp, div, sub, toPixel } from '../../../base/dec';
import { clockTime } from '../../../base/shared';
import { stopNoun } from '../../../base/stop-words';
import type { Market, Position } from '../../../plug';
import { displayedChange } from '../../replay/receipt';
import { useBox } from '../chart';
import { cash, pct, price, tone, useFeed, usePlug, val } from '../core';
import { Head } from '../look';
import { useFinish, whole } from '../look/finish';
import { type Run, useRecorded } from './now';
import { roomOf, rungs, type Rung } from './steps';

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
    <button type="button" className={kind} title={`Set the ${stopNoun(r.side)} at ${price(one.price, m)}`} onClick={() => pick(one.price)}>
      {said}
    </button>
  ) : (
    <div className={kind}>{said}</div>
  );
}
/** Once the position is gone, or the minutes are over: what the decision was worth at each of them against the other way. */
function Minutes({ run, m }: { run: Run; m: Market }) {
  const ref = useRef<HTMLDivElement>(null),
    { h } = useBox(ref, undefined, 'laid out'),
    L = useFinish().level,
    room = Math.max(0, h - 8),
    { stepMarks: marks } = run.result,
    // As many moments as there is room for: each one the hour has, or every second or fourth of them.
    every = [1, 2, 4].find((n) => Math.ceil(marks.length / n) * L <= room) ?? 4,
    all = marks.flatMap((one, i) =>
      i % every === 0 || i === marks.length - 1
        ? [
            {
              at: one.atMs,
              seen: i <= run.at,
              mark: one.marks.find((x) => x.symbol === m.id)?.markPrice,
              by: displayedChange(run.mine.frames[i]!.equity, run.other.frames[i]!.equity),
            },
          ]
        : [],
    ),
    shown = all.filter((x) => x.seen),
    most = Math.max(...shown.map((x) => Math.abs(toPixel(x.by))));
  return (
    <section className="panel book rungs">
      <Head name={run.decision ? 'Against doing nothing' : 'Against closing'} />
      <div className="level labels">
        Time<span>Price</span>
        <span>Difference</span>
      </div>
      <div className="ladder" ref={ref} style={{ '--level': `${whole(Math.max(L - 1, room / all.length))}px` } as CSSProperties}>
        {h > 0 && (
          <div className="stairs">
            {shown.map((x) => (
              <div key={x.at} className={`level ${cmp(x.by, '0') < 0 ? 'loses' : 'gains'}`}>
                <i style={{ width: `${(Math.abs(toPixel(x.by)) / (most || 1)) * 100}%` }} />
                <span className="muted">{clockTime(x.at, 'device', { bare: true, seconds: every < 4 })}</span>
                <span>{x.mark ? price(x.mark, m) : '—'}</span>
                <span className={tone(x.by)}>{cash(x.by, true)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
export function Rungs({ m }: { m: Market }) {
  const run = useRecorded()?.run,
    stands = val(useFeed(usePlug().positions))?.some((x) => x.market === m.id);
  return run && (run.over || !stands) ? <Minutes run={run} m={m} /> : <Prices m={m} />;
}
function Prices({ m }: { m: Market }) {
  const r = val(useFeed(usePlug().positions))?.find((x) => x.market === m.id),
    now = useRecorded(),
    ref = useRef<HTMLDivElement>(null),
    { h } = useBox(ref, undefined, 'laid out'),
    L = useFinish().level;
  const room = Math.max(0, h - 32),
    count = Math.max(4, Math.min(64, Math.floor(room / (h < 700 ? L : L + 4)))),
    hour = now?.scenario,
    all = useMemo(() => (r && h ? rungs(r, count, m.priceStep(r.mark), hour && roomOf(hour, r)) : null), [r, h, count, m, hour]);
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
        <span>Open P&amp;L</span>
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
