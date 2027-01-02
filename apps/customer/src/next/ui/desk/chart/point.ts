/**
 * What somebody can do with an open trade at a price they point at: end it there, or take half. One answer for the desk's card and for the phone's.
 * The exit itself gets a new price here. `whatIf` observes the exits that stand already on the way there, which is another question.
 */
import { currentStop } from '../../../base/held-now.ts';
import { cmp } from '../../../base/dec.ts';
import type { Dec, Draft, Order, Plug, Position } from '../../../plug.ts';
import { coverage, waitingAtStop } from '../protection.ts';
import { exitAt } from './marks.ts';

export interface AtPoint {
  /** On the losing side of the price now: what stands there is a stop, otherwise a target. */
  readonly stop: boolean;
  /** All of it, and what the whole trade makes then, after fees. Null: it can't, or it stands there already. */
  readonly all: { readonly draft: Draft; readonly makes: Dec } | null;
  readonly half: { readonly draft: Draft; readonly makes: Dec } | null;
  /** Only with a stop: what orders that wait on the way there would add to the loss. */
  readonly more: Dec | null;
}
/** `waiting`: the orders that fill on the way there and make the trade larger. Null: nothing can be said or done there now. */
export function atPoint(plug: Plug, row: Position, price: Dec, mark: Dec, waiting: readonly Order[]): AtPoint | null {
  if (plug.mode === 'watching' || cmp(price, mark) === 0 || row.guardsRead !== 'known') return null;
  const { market } = row,
    stop = exitAt(row, price, mark) === 'stop',
    exit = coverage(row, stop ? 'stop' : 'target');
  const full: Draft = { do: 'protect', market, stop: stop ? price : 'keep', target: stop ? 'keep' : price };
  const half: Draft = { do: 'close', market, kind: 'limit', price, share: '0.5' };
  const result = plug.preview(full),
    net = result.fromEntry;
  const targetFirst = exit.full && exit.trigger && cmp(price, exit.trigger) * (row.side === 'long' ? 1 : -1) >= 0;
  const part = !stop && !targetFirst ? plug.preview(half) : null;
  const changes = !exit.trigger || cmp(exit.trigger, price) !== 0 || (stop && currentStop(row).is === 'part');
  const all = changes && !result.problems.some((x) => x.weight === 'stops') && net != null ? net : null;
  const split = part && part.effect === 'shrinks' && !part.problems.some((x) => x.weight === 'stops') ? (part.fromEntry ?? null) : null;
  if (!all && !split) return null;
  return {
    stop,
    all: all ? { draft: full, makes: all } : null,
    half: split ? { draft: half, makes: split } : null,
    more: stop && all ? waitingAtStop(waiting, price) : null,
  };
}
/** The waiting orders that a price meets on its way from `now` to `to`, those that only close left out. */
export const onTheWay = (orders: readonly Order[], market: string, now: Dec, to: Dec): Order[] => {
  const between = (p: Dec): boolean => (cmp(to, now) < 0 ? cmp(p, to) >= 0 && cmp(p, now) <= 0 : cmp(p, to) <= 0 && cmp(p, now) >= 0);
  return orders.filter((o) => o.market === market && o.kind === 'limit' && !!o.price && !o.closesOnly && between(o.price));
};
/** Those of them that make this trade larger. */
export const growing = (orders: readonly Order[], row: Position): Order[] =>
  orders.filter((o) => o.side === (row.side === 'long' ? 'buy' : 'sell'));
/** What pressing it is called. */
export const endWords = (at: AtPoint): string =>
  at.stop ? 'Stop here' : at.all && cmp(at.all.makes, '0') > 0 ? 'Take profit' : 'Close here';
