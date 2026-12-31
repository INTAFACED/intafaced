/** Several targets on one trade: what a screen begins with, and how those that stand are read back. The engine judges them; this holds no rule of its own. */
import type { Aim, Dec, Guard, Live, Order } from '../plug.ts';
import { still } from './still.ts';
import { cmp, div, isDec, mul, sub } from './dec.ts';

/** A plug that doesn't say: nothing is offered. */
export const ONE_TARGET: Live<boolean> = still<boolean>({ is: 'known', value: false, at: 0 });
export const MOST_TARGETS = 5;

/** What a field holds: its price and its percent of the trade. */
export interface TargetField {
  readonly at: string;
  readonly percent: string;
}
/** "50" and "50", "34", "33" and "33": whole percents that come to 100. */
export const evenly = (many: number): readonly string[] =>
  Array.from({ length: many }, (_, i) => String(Math.floor(100 / many) + (i < 100 % many ? 1 : 0)));

const good = (x: string): boolean => isDec(x) && cmp(x, '0') > 0;
/** As it is asked of the engine. A field that is empty stays empty, so the engine says which one. */
export const aimOf = ({ at, percent }: TargetField): Aim => ({ at: at || '0', share: good(percent) ? div(percent, '100', 'floor') : '0' });

/** The one the price meets first: where a screen can show only one. */
export function nearestAt(side: 'long' | 'short', fields: readonly TargetField[]): Dec | null {
  return fields
    .map((one) => one.at)
    .filter(good)
    .reduce<Dec | null>((best, at) => (best === null || cmp(at, best) === (side === 'long' ? -1 : 1) ? at : best), null);
}

/** Where one more begins: as much further as the first one is away. Null: nothing to measure from. */
export function oneFurther(from: Dec | null | undefined, fields: readonly TargetField[]): Dec | null {
  const [first] = fields;
  if (!from || !first || !good(from) || !good(first.at)) return null;
  const at = sub(first.at, mul(sub(from, first.at), String(fields.length), 'floor'));
  return cmp(at, '0') > 0 ? at : null;
}

const inParts = (aims: readonly Aim[]): boolean => aims.length > 1 || aims.some((one) => cmp(one.share, '1') !== 0);
/** The share that comes out as this size again, once it is taken in whole steps of the market. */
const shareOf = (part: Dec, all: Dec): Dec => div(part, all, 'ceil');
/** The targets that stand on a trade now, where there are several or one for a part. Undefined: one for all of it, or none. */
export function standingAims(size: Dec, guards: readonly Guard[] | undefined): readonly Aim[] | undefined {
  const aims = (guards ?? [])
    .filter((one) => one.kind === 'target' && one.state === 'armed' && good(one.covers))
    .map((one) => ({ at: one.trigger, share: cmp(one.covers, size) >= 0 ? '1' : shareOf(one.covers, size) }));
  return inParts(aims) ? aims : undefined;
}
/** The same of an order that waits. */
export function waitingAims(order: Pick<Order, 'id' | 'size'>, orders: readonly Order[]): readonly Aim[] | undefined {
  const aims = orders.flatMap((one) =>
    one.waitsFor === order.id && one.role === 'target' && one.trigger && good(one.size)
      ? [{ at: one.trigger, share: cmp(one.size, order.size) >= 0 ? '1' : shareOf(one.size, order.size) }]
      : [],
  );
  return inParts(aims) ? aims : undefined;
}
