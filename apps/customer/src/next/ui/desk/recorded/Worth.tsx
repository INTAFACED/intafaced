/** What each way out is worth at the prices around the one of now, beside each other and to the cent. It takes the room there is, and advises nothing. */
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { cmp, div, sub } from '../../../base/dec';
import type { Dec, Market, Position } from '../../../plug';
import { useBox } from '../chart';
import { cash, pct, price, tone } from '../core';
import { rungs, type Rung } from './steps';

export interface Way {
  readonly name: string;
  /** What it comes to if the price goes there. Null: nobody can say. */
  at(there: Rung): Dec | null;
  /** Their hand is on it. */
  readonly on?: boolean;
}
/** Of a row, at least and at most; and of the line that says what the sums are. */
const ROW = 19,
  TALL = 27,
  SAYS = 20,
  MOST = 26;
export function Worth({
  r,
  m,
  room,
  ways,
  says,
}: {
  r: Position;
  m: Market;
  /** How far around the price of now it looks. */
  room: Dec;
  ways: readonly Way[];
  says: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    table = useRef<HTMLTableElement>(null),
    { w, h } = useBox(ref, undefined, 'laid out'),
    // An amount is never cut off. Where they are too long the percent leaves first, and then the whole table.
    [slim, cut] = useState<{ w: number; by: 0 | 1 | 2 }>({ w: 0, by: 0 }),
    by = slim.w === w ? slim.by : 0,
    // The names above it, and the line below.
    seats = Math.min(MOST, Math.floor((h - ROW - SAYS) / ROW)),
    tall = Math.min(TALL, Math.floor((h - SAYS) / (seats + 1))),
    lost = Math.max(2, Math.ceil((seats - 1) * 0.64)),
    { above, below } = useMemo(() => rungs(r, lost * 2, m.priceStep(r.mark), room), [r, lost, m, room]);
  useLayoutEffect(() => {
    if (by < 2 && table.current && ref.current && table.current.offsetWidth > ref.current.clientWidth + 1) cut({ w, by: by === 0 ? 1 : 2 });
  }, [by, w, seats, ways]);
  // A trade that falls loses downwards, and a short upwards: the side that hurts has more of the room.
  const long = r.side === 'long',
    up = long ? above.slice(-Math.max(1, seats - 1 - lost)) : above.slice(-lost),
    down = long ? below.slice(0, lost) : below.slice(0, Math.max(1, seats - 1 - lost)),
    now: Rung = { price: r.mark, profit: r.profit },
    row = (x: Rung, here = false) => (
      <tr key={x.price} className={here ? 'here' : undefined}>
        <th scope="row">{price(x.price, m)}</th>
        {!by && (
          <td className={x.ends ? 'ends far' : 'far'}>
            {here ? 'now' : x.ends ? 'Liq.' : pct(div(sub(x.price, r.mark), r.mark, 'half-up'), 1)}
          </td>
        )}
        {ways.map((way) => {
          const made = way.at(x);
          return (
            <td key={way.name} className={made === null ? undefined : tone(made)} data-on={way.on || undefined}>
              {made === null ? '–' : cash(made, true)}
            </td>
          );
        })}
      </tr>
    );
  return (
    <div className="worth" ref={ref} data-none={by === 2 || undefined} style={{ '--row': `${tall}px` } as CSSProperties}>
      {seats >= 4 && by < 2 && cmp(r.size, '0') > 0 && (
        <table ref={table}>
          <caption>{says}</caption>
          <thead>
            <tr>
              <th scope="col" colSpan={by ? 1 : 2}>
                If {m.base} goes to
              </th>
              {ways.map((way) => (
                <th key={way.name} scope="col" data-on={way.on || undefined}>
                  {way.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {up.map((x) => row(x))}
            {row(now, true)}
            {down.map((x) => row(x))}
          </tbody>
        </table>
      )}
    </div>
  );
}
