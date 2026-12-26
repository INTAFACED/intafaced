/** What each way out is worth at the prices around the one of now, beside each other and to the cent. It takes the room there is, and advises nothing. */
import { useMemo, useRef, type CSSProperties } from 'react';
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
const ROW = 21;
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
    { h } = useBox(ref, undefined, 'laid out'),
    // The names above it, and the line that says what the sums are.
    seats = Math.min(24, Math.floor((h - ROW - 20) / ROW)),
    lost = Math.max(2, Math.ceil((seats - 1) * 0.64)),
    { above, below } = useMemo(() => rungs(r, lost * 2, m.priceStep(r.mark), room), [r, lost, m, room]);
  // A trade that falls loses downwards, and a short upwards: the side that hurts has more of the room.
  const long = r.side === 'long',
    up = long ? above.slice(-Math.max(1, seats - 1 - lost)) : above.slice(-lost),
    down = long ? below.slice(0, lost) : below.slice(0, Math.max(1, seats - 1 - lost)),
    now: Rung = { price: r.mark, profit: r.profit },
    row = (x: Rung, here = false) => (
      <tr key={x.price} className={here ? 'here' : undefined}>
        <th scope="row">{price(x.price, m)}</th>
        <td className={x.ends ? 'ends' : undefined}>
          {here ? 'now' : x.ends ? 'Liq.' : pct(div(sub(x.price, r.mark), r.mark, 'half-up'), 1)}
        </td>
        {ways.map((w) => {
          const made = w.at(x);
          return (
            <td key={w.name} className={made === null ? undefined : tone(made)} data-on={w.on || undefined}>
              {made === null ? '–' : cash(made, true)}
            </td>
          );
        })}
      </tr>
    );
  return (
    <div className="worth" ref={ref} style={{ '--row': `${ROW}px` } as CSSProperties}>
      {seats >= 4 && cmp(r.size, '0') > 0 && (
        <table>
          <caption>{says}</caption>
          <thead>
            <tr>
              <th scope="col" colSpan={2}>
                If {m.base} goes to
              </th>
              {ways.map((w) => (
                <th key={w.name} scope="col" data-on={w.on || undefined}>
                  {w.name}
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
