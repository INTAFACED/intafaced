import { aheadAt, atStop } from '../../../base/exits';
import { stopCap } from '../../../base/stop-words';
import { abs, cmp } from '../../../base/dec';
import { noBetter } from '../../../base/dollars';
import { usualStop } from '../../../base/usual-stop';
import type { Dec, Draft, Live, Market, Order, Plug, Side } from '../../../plug';
import { cash, pct, price, useFeed, usePlug, val } from '../core';
import { valid } from './plan';

const NEVER = { is: 'known', value: null, at: 0 } as const;
const NOBODY: Live<Dec | null> = { read: () => NEVER, watch: () => () => {} };
export interface Usual {
  side: Side;
  price: Dec;
  away: Dec;
  loses: Dec;
  /** Counted from the price of now: the trade is open already. */ ahead: boolean;
  draft: Draft;
}
/** `wanted`: the past is read only while there is a place for the offer. */
export function useUsual(wanted: boolean): Dec | null {
  const p = usePlug();
  return val(useFeed((wanted && p.usualStop) || NOBODY)) ?? null;
}
/** Their usual stop on this very trade, and what the engine says it would lose there. Null: it can't stand, and then nothing is said. */
export function usualFor(
  p: Plug,
  m: Market | undefined,
  away: Dec | null,
  side: Side,
  entry: Dec | null | undefined,
  draft: (stop: Dec) => Draft,
): Usual | null {
  if (!m || !away || !entry || !valid(entry)) return null;
  const at = usualStop(entry, side, away, m.priceStep(entry));
  if (!valid(at)) return null;
  const d = draft(at),
    v = p.preview(d),
    loses = v.ownIfStop ?? atStop(v);
  return loses == null || v.problems.some((x) => x.weight === 'stops')
    ? null
    : { side, price: at, away, loses, ahead: v.ownIfStop == null && aheadAt(v, 'stop') !== null, draft: d };
}
/** A stop is on its way to what is open: an order filled in part, and what it came with isn't set on that part yet. Nobody needs a second one. */
export const onItsWay = (orders: readonly Order[] | null | undefined, market: string) =>
  !orders ||
  orders.some(
    (o) =>
      o.market === market &&
      o.role === 'stop' &&
      !!o.waitsFor &&
      orders.every((x) => x.id !== o.waitsFor || typeof x.filled !== 'string' || cmp(x.filled, '0') > 0),
  );
/** An offer, in one grey line: nothing is filled in and nothing goes out until it is taken, and then the review comes first. */
export function UsualLine({
  of: u,
  m,
  take,
  tab = true,
}: {
  of: Usual;
  m?: Market | undefined;
  take: () => void;
  /** Tab still takes it. */ tab?: boolean;
}) {
  return (
    <button type="button" className="offer" onClick={take}>
      <span className="keep">
        {stopCap(u.side)} {price(u.price, m)}, your usual {pct(u.away, 1, false)}.
      </span>{' '}
      <span className="keep">
        You’d {cmp(u.loses, '0') < 0 ? 'lose' : 'keep'} {cash(abs(noBetter(u.loses)))}
        {u.ahead ? ' from now' : ''}.
        {tab && (
          <>
            {' '}
            <kbd>Tab</kbd>
          </>
        )}
      </span>
    </button>
  );
}
/** Tab takes the offer once. Somebody who leaves it after that has said no: the line stays for the pointer, and Tab goes on as always. */
export const takes = (e: { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; repeat?: boolean }) =>
  e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat;
