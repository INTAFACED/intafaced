/**
 * What the order or the open trade of the account in this browser comes to, in the few figures that decide it: both fees, what is left, and the one
 * loss at the stop, counted from the price that stands beside it. The same order with an account of ours has every figure, also the worst fill.
 */
import type { Dec, Market, Position, Preview, Side } from '../../../plug';
import { ifClosed } from '../../../base/at-price';
import { abs, cmp, mul, round, sub } from '../../../base/dec';
import { shownOpenSums } from '../../../base/dollars';
import { madeInCents } from '../../../base/total';
import { stopNoun } from '../../../base/stop-words';
import { cash, Cash, makes, Pair, price, tone, units } from '../core';
import { coverage } from '../protection';
import type { Plan } from './plan';

const minus = (a: Dec) => (cmp(a, '0') < 0 ? '0' : a);
/** Both fees of a trade that got in and out at these two prices and made this, and the part of them the way out costs. */
export function feesOf(v: Pick<Preview, 'size' | 'price' | 'fee'>, side: Side, exit: Dec, made: Dec): { both: Dec; out: Dec } | null {
  if (!v.size || !v.price || v.fee == null) return null;
  const move = side === 'long' ? sub(exit, v.price) : sub(v.price, exit),
    both = round(minus(sub(mul(v.size, move, 'half-up'), made)), 2, 'half-up'),
    into = round(v.fee, 2, 'ceil');
  return { both, out: minus(sub(both, into)) };
}
const Result = ({ name, made }: { name: string; made: Dec }) => (
  <Pair name={<b>{name}</b>}>
    <b className={tone(made)}>{makes(made)}</b>
  </Pair>
);
export function PlayOrder({ m, t, v, ifStop, ifTarget }: { m: Market; t: Plan; v: Preview; ifStop: Dec | null; ifTarget: Dec | null }) {
  const sums = shownOpenSums(v),
    { side } = t,
    waits = t.kind === 'limit' || t.when != null,
    fees = ifStop != null && valid(t.stopValue) ? feesOf(v, side, t.stopValue, ifStop) : null,
    alone = v.effect === 'adds' ? ' · this order' : '';
  return (
    <div className="estimate sizing playSums">
      <Pair name="Quantity">
        {units(v.size)} {m.base}
      </Pair>
      <Pair name={waits ? 'Entry' : 'Mark'}>{price(waits ? (v.price ?? t.when ?? t.ref) : (t.quote?.mark ?? v.price), m)}</Pair>
      <Pair name="Value">{cash(v.value)}</Pair>
      {v.fee != null && (
        <Pair name={side === 'long' ? 'Buy fee' : 'Sell fee'}>
          <Cash of={v.fee} says={sums.fee ?? v.fee} />
        </Pair>
      )}
      {fees && <Pair name={'Exit fee at ' + stopNoun(side)}>{cash(fees.out)}</Pair>}
      <Pair name="Available after">{cash(sums.freeAfter)}</Pair>
      {v.liquidation.after && <Pair name="Liquidation">{price(v.liquidation.after, m)}</Pair>}
      {(ifStop != null || ifTarget != null) && (
        <div className="playResult">
          {ifStop != null && <Result name={'At ' + stopNoun(side) + alone} made={ifStop} />}
          {ifTarget != null && <Result name={'At target' + alone} made={ifTarget} />}
          <small>{fees ? `Includes ${cash(fees.both)} in estimated fees. ` : 'Fees included. '}The fill price can vary.</small>
        </div>
      )}
    </div>
  );
}
const valid = (v: string | null | undefined): v is string => !!v && /^\d/.test(v) && cmp(v, '0') > 0;
/** The open trade, where nothing new is typed. */
export function PlayPosition({ m, t, pos }: { m: Market; t: Plan; pos: Position }) {
  const stop = coverage(pos),
    target = coverage(pos, 'target'),
    at = (exit: Dec | null | undefined) => {
      const then = exit ? t.p.whatIf({ [m.id]: exit }).positions.find((one) => one.market === m.id) : null;
      return then ? ifClosed(then) : null;
    },
    ifStop = stop.full ? at(stop.trigger) : null,
    ifTarget = target.full ? at(target.trigger) : null;
  return (
    <div className="estimate sizing playSums">
      <Pair name="Quantity">
        {units(pos.size)} {m.base} {pos.side}
      </Pair>
      <Pair name="Entry">{price(pos.entry, m)}</Pair>
      <Pair name="Mark">{price(pos.mark, m)}</Pair>
      <Pair name="Value">{cash(abs(mul(pos.size, pos.mark, 'half-up')))}</Pair>
      <Pair name="Open P&L">
        <span className={tone(madeInCents(pos))}>{cash(madeInCents(pos), true)}</span>
      </Pair>
      <Pair name="Available">{cash(t.free)}</Pair>
      {pos.liquidation && <Pair name="Liquidation">{price(pos.liquidation, m)}</Pair>}
      <div className="playResult">
        {stop.full ? (
          ifStop != null && <Result name={'At ' + stopNoun(pos.side)} made={ifStop} />
        ) : (
          <Pair name={<b>Stop</b>}>
            <b className="warn">{stop.status}</b>
          </Pair>
        )}
        {ifTarget != null && <Result name="At target" made={ifTarget} />}
        {(ifStop != null || ifTarget != null) && <small>Fees and funding included. The fill price can vary.</small>}
      </div>
    </div>
  );
}
