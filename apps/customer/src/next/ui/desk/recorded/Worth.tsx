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
  /** Its sums stand on the choice itself or beside another. Where all of them find no place, 1 goes first and then 2. */
  readonly spare?: 1 | 2;
}
/** Of a row, at least and at most; and of the line that says what the sums are. */
const ROW = 19,
  TALL = 27,
  LINE = 15,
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
    // An amount is never cut off. Where they are too long the percent leaves first, then the ways that can be spared, and at last the whole table.
    [slim, cut] = useState({ w: 0, by: 0 }),
    by = slim.w === w ? slim.by : 0,
    shown = ways.filter((x) => !x.spare || by <= x.spare),
    none = 2 + Math.max(0, ...ways.map((x) => x.spare ?? 0)),
    // The names above it, and what is said below: about five and a half pixels for each letter.
    foot = 5 + LINE * Math.max(1, w ? Math.ceil((says.length * 5.6) / w) : 1),
    seats = Math.min(MOST, Math.floor((h - ROW - foot) / ROW)),
    tall = Math.min(TALL, Math.floor((h - foot) / (seats + 1))),
    lost = Math.max(2, Math.ceil((seats - 1) * 0.64)),
    { above, below } = useMemo(() => rungs(r, lost * 2, m.priceStep(r.mark), room), [r, lost, m, room]);
  useLayoutEffect(() => {
    if (table.current && ref.current) {
      const g = globalThis as any;
      (g.worthy ??= []).push([by, w, h, table.current.offsetWidth, ref.current.clientWidth, table.current.innerText.slice(0, 160)]);
    }
    if (by < none && table.current && ref.current && table.current.offsetWidth > ref.current.clientWidth + 1) cut({ w, by: by + 1 });
  }, [by, none, w, seats, ways]);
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
        {shown.map((way) => {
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
    <div
      className="worth"
      ref={ref}
      data-none={by === none || undefined}
      data-by={by}
      style={{ '--row': `${tall}px`, '--foot': `${foot}px` } as CSSProperties}
    >
      {seats >= 4 && by < none && cmp(r.size, '0') > 0 && (
        <table ref={table}>
          <caption>{says}</caption>
          <thead>
            <tr>
              <th scope="col" colSpan={by ? 1 : 2}>
                If {m.base} goes to
              </th>
              {shown.map((way) => (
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
