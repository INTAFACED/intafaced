/** Several limit orders across a price band: how the ticket asks for them, and how each of them is shown wherever they are told. */
import type { Market, Preview } from '../../../plug';
import { price, units } from '../core';
import { Field } from '../look';
import { RUNGS, valid, type Plan } from './plan';
import './ladder.css';

/** The two ends of the band, on the line where the one limit price stood. */
export function Band({ m, t }: { m: Market; t: Plan }) {
  const step = (raw: string) => m.priceStep(valid(raw) ? raw : (t.quote?.mark ?? '1')),
    long = Math.max(t.from.length, t.to.length);
  return (
    <div className="band" style={{ '--long': long } as React.CSSProperties}>
      <Field label="From" step={step(t.from)} value={t.from} change={t.fromTo} counts={{ near: t.quote?.mark }} />
      <Field label="To" step={step(t.to)} value={t.to} change={t.toTo} counts={{ near: t.quote?.mark }} />
    </div>
  );
}
const COUNTS = Array.from({ length: RUNGS.most - RUNGS.fewest + 1 }, (_, i) => RUNGS.fewest + i);
/** How many orders: one more or one fewer is one press. It stands on the line of the fill, so nothing under it moves. */
export function Count({ t }: { t: Plan }) {
  return (
    // A press leaves the cursor in Size, so that Enter reviews the order and never adds another one.
    <span className="rungCount" onMouseDown={(e) => e.target instanceof HTMLButtonElement && e.preventDefault()}>
      <small>Orders</small>
      <button type="button" aria-label="One order fewer" disabled={t.count <= RUNGS.fewest} onClick={() => t.countTo(t.count - 1)}>
        −
      </button>
      <select aria-label="Orders" value={t.count} onChange={(e) => t.countTo(Number(e.target.value))}>
        {COUNTS.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <button type="button" aria-label="One order more" disabled={t.count >= RUNGS.most} onClick={() => t.countTo(t.count + 1)}>
        +
      </button>
    </span>
  );
}
/** The ticket reserves these rows before the priced orders arrive. Narrow lists can still wrap. */
export const rungColumns = (count: number) => (count > 4 ? 2 : 1);

/** Each order with its price and its size, in the order in which they are sent and in which the price meets them. */
export function Rungs({
  list,
  base,
  m,
}: {
  list: NonNullable<Preview['rungs']>;
  /** Absent where the line above says of which coin the sizes are, and there is room for two columns only without it. */ base?:
    string | undefined;
  m?: Market | undefined;
}) {
  return (
    <ol className={rungColumns(list.length) === 2 ? 'rungs many' : 'rungs'}>
      {list.map((one, i) => (
        <li key={i}>
          <small>{i + 1}</small>
          <span>{price(one.price, m)}</span>
          <b>
            {units(one.size)}
            {base && ' ' + base}
          </b>
        </li>
      ))}
    </ol>
  );
}
