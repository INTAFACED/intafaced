/** Several targets on one trade: what a screen begins with, and how those that stand are read back. The engine judges them; this holds no rule of its own. */
import { hundredths, nearest } from './cents.ts';
import type { Aim, Dec, Guard, Live, Order, Side } from '../plug.ts';
import { still } from './still.ts';
import { abs, add, cmp, div, fromAtoms, isDec, mul, round, sub, toStep } from './dec.ts';

/** A plug that doesn't say: nothing is offered. */
export const ONE_TARGET: Live<boolean> = still<boolean>({ is: 'known', value: false, at: 0 });
export const MOST_TARGETS = 5;

/** What a field holds: its price and its percent of the trade. */
export interface TargetField {
  readonly at: string;
  readonly percent: string;
  /** The exact part of one that stands already. It goes when its percent is typed over. */
  readonly share?: Dec | undefined;
}
/** As they were kept. Null: one of them can't be read, and then none of them counts. */
export const readTargets = (is: unknown): readonly TargetField[] | null =>
  Array.isArray(is) &&
  is.every(
    (one: Partial<TargetField> | null) =>
      typeof one?.at === 'string' && typeof one.percent === 'string' && /^(?:string|undefined)$/.test(typeof one.share),
  )
    ? (is as readonly TargetField[])
    : null;
/** "50" and "50", "34", "33" and "33": whole percents that come to 100. */
export const evenly = (many: number): readonly string[] =>
  Array.from({ length: many }, (_, i) => String(Math.floor(100 / many) + (i < 100 % many ? 1 : 0)));

const good = (x: string): boolean => isDec(x) && cmp(x, '0') > 0;
/** As it is asked of the engine. A field that is empty stays empty, so the engine says which one. */
export const aimOf = ({ at, percent, share }: TargetField): Aim => ({
  at: at || '0',
  share: share ?? (good(percent) ? div(percent, '100', 'floor') : '0'),
});

/** The one the price meets first: where a screen can show only one. */
export function nearestAt(side: Side, fields: readonly TargetField[]): Dec | null {
  return fields
    .map((one) => one.at)
    .filter(good)
    .reduce<Dec | null>((best, at) => (best === null || cmp(at, best) === (side === 'long' ? -1 : 1) ? at : best), null);
}

type Step = (price: Dec) => Dec;
/**
 * Where one more begins: past the furthest that stands, by as much as the nearest is away from the start. Never at the price of one that stands,
 * whichever was taken off before and however wide the steps are. Null: nothing to measure from.
 */
function oneFurther(side: Side, from: Dec | null | undefined, fields: readonly TargetField[], step: Step): Dec | null {
  const near = nearestAt(side, fields),
    far = nearestAt(side === 'long' ? 'short' : 'long', fields);
  if (!from || !good(from) || !near || !far) return null;
  const past = (by: Dec): Dec => {
    const at = side === 'long' ? add(far, by) : sub(far, by);
    return cmp(at, '0') > 0 ? toStep(at, step(at), 'half-up') : '0';
  };
  const even = past(abs(sub(near, from))),
    at = cmp(even, far) === (side === 'long' ? 1 : -1) ? even : past(step(far));
  return good(at) ? at : null;
}

/** How much of the trade none of them closes, in percent. Below zero: they ask for more than all of it. */
export const leftOver = (fields: readonly TargetField[]): Dec =>
  fields.reduce((left, one) => sub(left, one.share ? mul(one.share, '100', 'half-up') : good(one.percent) ? one.percent : '0'), '100');
/** The same to read. A little that is left never reads as nothing. Null: all of it has a target. */
export const leftWords = (left: Dec): string | null => {
  const read = nearest(left);
  return cmp(left, '0') <= 0 ? null : cmp(read, '0') === 0 ? 'Less than 0.01%' : `${read}%`;
};
/** Nobody chose who closes how much, so they go on sharing alike when one comes or goes. */
const alike = (fields: readonly TargetField[]): boolean => {
  const each = evenly(fields.length);
  return fields.every((one, i) => !one.share && one.percent === each[i]);
};
const shared = (fields: readonly TargetField[]): readonly TargetField[] => {
  const each = evenly(fields.length);
  return fields.map(({ at }, i) => ({ at, percent: each[i]! }));
};
export function withOneMore(fields: readonly TargetField[], side: Side, from: Dec | null | undefined, step: Step): readonly TargetField[] {
  const at = oneFurther(side, from, fields, step) ?? '';
  if (alike(fields)) return shared([...fields, { at, percent: '' }]);
  const share = restOf(fields);
  return [...fields, share ? { at, percent: readable(mul(share, '100', 'half-up')), share } : { at, percent: '' }];
}
/**
 * All that the others leave, exactly. Each share that stands was rounded up by less than 10^-18, so that much for each goes back on:
 * without it this one would come out a size step short. The engine allows for it. Null: they leave nothing.
 */
function restOf(fields: readonly TargetField[]): Dec | null {
  const left = fields.reduce((rest, one) => sub(rest, aimOf(one).share), '1');
  return cmp(left, '0') > 0 ? add(left, fromAtoms(BigInt(fields.filter((one) => one.share).length))) : null;
}
export function withoutOne(fields: readonly TargetField[], i: number): readonly TargetField[] {
  const rest = fields.filter((_, at) => at !== i);
  return alike(fields) ? shared(rest) : rest;
}
/** Halves of a size in whole steps are 49.99 and 50.01 percent. Whoever asked for 50 reads 50. */
const readable = (percent: Dec): Dec => {
  const whole = round(percent, 0, 'half-up'),
    off = sub(percent, whole);
  return cmp(whole, '0') > 0 && cmp(off, '0.05') < 0 && cmp(off, '-0.05') > 0 ? whole : hundredths(percent, 'half-up');
};
/** Those that stand, as fields. A percent is rounded to read, and the exact part goes with it. */
export const fieldsOf = (aims: readonly Aim[]): readonly TargetField[] =>
  aims.map(({ at, share }) => ({ at, percent: readable(mul(share, '100', 'half-up')), share }));
/** Whether the exchange holds exactly this one, at this price and for this share. Anything else was only typed and sells nothing yet. */
export const holds = (standing: readonly TargetField[] | undefined, one: TargetField): boolean =>
  good(one.at) && !!standing?.some((was) => cmp(aimOf(was).at, one.at) === 0 && cmp(aimOf(was).share, aimOf(one).share) === 0);
/** All of it at one price: then it is one target like any other. */
export const single = (fields: readonly TargetField[]): string | null =>
  fields.length === 1 && cmp(aimOf(fields[0]!).share, '1') === 0 ? fields[0]!.at : null;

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
