import { waitingSize } from '../../base/waiting-size.ts';
import { useEffect, useRef } from 'react';
export { aged } from '../../base/held-now.ts';
import { bareOf, comesLate, forAll, heldByUs, several } from '../../base/cover.ts';
import { add, cmp, isZero, plain, sub, mul } from '../../base/dec.ts';
import { OVER_TIME } from '../../base/spread.ts';
import { besideReview } from '../../base/exits.ts';
import { targetFiredSays } from '../../base/fired.ts';
import { noStopStatus, stopCap } from '../../base/stop-words.ts';
import type { Dec, Exit, Guard, Order, Position, Preview } from '../../plug';

export { comesLate as tooLate };
/** `all`: several exits, each for its own part, together cover the whole position. There is no single price for it then. */
export interface Cover {
  status: string;
  full: boolean;
  trigger?: Dec | undefined;
  all?: boolean;
  none?: boolean;
  uncovered?: Dec;
  /** It stands for all of it, and nobody can count on that (`Exit.unsure`). */
  unsure?: NonNullable<Exit['unsure']> | undefined;
  /** One for all of it stands too, and comes after the liquidation. */
  lateToo?: boolean;
}
const partOf = (p: Position, covered: Dec): string => `Partial · ${covered} of ${p.size}`;
/** None waits. One that fired and still fills is told by itself. */
const noTarget = (p: Position): string => (p.targetFired ? targetFiredSays(plain(p.targetFired.left)) : 'No take profit');
/** The existence of an exit instruction does not tell us whether it is working. */
export function coverage(p: Position, kind: Guard['kind'] = 'stop'): Cover {
  const exit = p[kind];
  const orders = p.guards?.filter((g) => g.kind === kind);
  const armed = orders?.filter((g) => g.state === 'armed');
  // One behind the liquidation closes nothing, however much it is for.
  const inTime = kind === 'stop' ? armed?.filter((g) => !comesLate(p, g.trigger)) : armed;
  // Where those at the exchange close all of it together, they alone are counted on. One that our server holds is named by itself then.
  const there = inTime?.filter((g) => g.rests !== 'ours');
  const active = there?.length && cmp(add(...there.map((g) => g.covers)), p.size) >= 0 ? there : inTime;
  const allAt = (of: readonly Guard[] | undefined) =>
    of?.find((g) => cmp(add(...of.filter((x) => cmp(x.trigger, g.trigger) === 0).map((x) => x.covers)), p.size) >= 0);
  // Several resting stops may cover the same units. Only one price for the
  // entire size establishes full coverage without an allocation record: an
  // order that takes the old stop along leaves two at that price.
  const whole = allAt(active);
  const unsure = kind === 'stop' && exit?.unsure ? { unsure: exit.unsure } : {};
  const trigger = orders ? whole?.trigger : exit?.trigger;
  if (p.guardsRead !== 'known') return { status: p.guardsRead === 'old' ? 'Check exits' : 'Unknown', full: false };
  if (orders?.some((g) => g.state === 'lost')) return { status: kind === 'stop' ? 'Lost stop' : 'Lost take profit', full: false };
  if (!orders && kind === 'stop' && exit && comesLate(p, exit.trigger))
    return { status: 'After liquidation', full: false, trigger: exit.trigger };
  if (!orders && exit && !forAll(exit)) {
    return { status: partOf(p, sub(p.size, bareOf(exit, p.size))), uncovered: bareOf(exit, p.size), full: false, trigger };
  }
  if (trigger) return { status: 'Active', full: true, trigger, ...unsure };
  if (armed?.length && !active?.length) return { status: 'After liquidation', full: false, trigger: (allAt(armed) ?? armed[0]!).trigger };
  if (active?.length) {
    // An order that adds to a position brings a stop of its own size, and each closes its own part.
    const covers = add(...active.map((g) => g.covers));
    const late = armed!.length > inTime!.length && allAt(armed) ? { lateToo: true } : {};
    if (active.length > 1 && cmp(covers, p.size) >= 0)
      return {
        status: new Set(active.map((g) => plain(g.trigger))).size + (kind === 'stop' ? ' stops' : ' take profits'),
        full: false,
        all: true,
        ...unsure,
        ...late,
      };
    return {
      status: partOf(p, covers),
      uncovered: sub(p.size, covers),
      full: false,
      trigger: active.every((g) => cmp(g.trigger, active[0]!.trigger) === 0) ? active[0]!.trigger : undefined,
      ...late,
    };
  }
  if (orders?.some((g) => g.state === 'asked')) return { status: 'Unconfirmed', full: false };
  if (orders?.some((g) => g.state === 'waiting')) return { status: 'Waiting', full: false };
  return {
    status: kind === 'stop' ? (p.fired ? `${stopCap(p.side)} fired` : noStopStatus(p.side)) : noTarget(p),
    full: false,
    ...(kind === 'stop' && !p.fired ? { none: true } : {}),
  };
}
const resting = (p: Position, kind: Guard['kind'] = 'stop') => p.guards?.filter((g) => g.kind === kind && g.state === 'armed') ?? [];
export { several };
/** Where a moved stop starts: at the one there is, or at the one the price meets first. Wherever it goes, it stands for the whole position
 * then, and takes the place of every other. Null: none stands, or nobody can say so. */
export function movable(p: Position): string | null {
  if (p.guardsRead !== 'known' || heldByUs(p) || p.guards?.some((g) => g.kind === 'stop' && g.state === 'lost')) return null;
  return coverage(p).trigger ?? (resting(p).length ? (p.stop?.trigger ?? null) : null);
}
/** Nothing new from the exchange: the exit as it was last read. The age beside it says that nobody could check it since. */
export const asRead = (p: Position, kind: Guard['kind'] = 'stop'): Cover =>
  p.guardsRead !== 'old'
    ? coverage(p, kind)
    : {
        full: !!p[kind] && isZero(bareOf(p[kind], p.size)),
        trigger: p[kind]?.trigger,
        status: !p[kind]
          ? kind === 'stop'
            ? p.fired
              ? `${stopCap(p.side)} fired`
              : noStopStatus(p.side)
            : noTarget(p)
          : isZero(bareOf(p[kind], p.size))
            ? 'Active'
            : partOf(p, sub(p.size, bareOf(p[kind], p.size))),
        ...(!p[kind] && kind === 'stop' && !p.fired ? { none: true } : {}),
      };
export function urgency(p: Position) {
  // A stop lost on fill must stay directly under its recovery action.
  if (p.guards?.some((g) => g.kind === 'stop' && g.state === 'lost')) return -1;
  if (p.room != null && cmp(p.room, '0.03') < 0) return 0;
  const stop = coverage(p);
  if (stop.unsure || (!stop.full && !stop.all)) return 1;
  return 2;
}

export function useNearLiquidation(p: Position | undefined) {
  const previous = useRef<{ market: string; side: string; opened: number | null; near: boolean } | null>(null);
  const last = previous.current;
  const active = p && last?.market === p.market && last.side === p.side && last.opened === p.openedAt && last.near;
  const near = p?.room != null && cmp(p.room, active ? '0.035' : '0.03') < (active ? 1 : 0);
  useEffect(() => {
    previous.current = p ? { market: p.market, side: p.side, opened: p.openedAt, near } : null;
  }, [p, near]);
  return near;
}

/** Compare the same position at two stops. A changed size, missing exit
 * cost or unverified stop does not support an incremental loss figure. */
export function lessAtStop(p: Position, next: string, v: Pick<Preview, 'ifStop' | 'rate'>) {
  const [current, previous, result] = [coverage(p), besideReview(v, p.stop?.result), v.ifStop];
  // Several stops have no one price to compare. What they lose together has, once they cover everything.
  if (several(p)) {
    const was = current.full || current.all ? previous : null;
    return was !== null && result != null && cmp(was, result) > 0 ? { less: sub(was, result) } : null;
  }
  if (!current.full || !current.trigger || !p.stop || cmp(p.stop.trigger, current.trigger) !== 0) return null;
  if (cmp(next, current.trigger) * (p.side === 'long' ? 1 : -1) >= 0) return null;
  return { less: result != null && previous !== null && cmp(previous, result) > 0 ? sub(previous, result) : null };
}

/** The same against the stop that was read together with the review, where the page's own look at it is of a moment ago. */
export function lessThanStood({ side }: Position, stood: Preview['stood'], next: string, result: string | null) {
  if (!stood || cmp(next, stood.stop) * (side === 'long' ? 1 : -1) >= 0) return null;
  return { less: result != null && stood.makes != null && cmp(stood.makes, result) > 0 ? sub(stood.makes, result) : null };
}

/** A half that would round up to the whole position needs a separate press. Closing all of it takes its stop and target along: that is no surprise. */
export function sameReduction(sealed: import('../../plug').Reviewed, was: Position, now: Position | undefined, share: '1' | '0.5') {
  const { draft: d, preview: v } = sealed;
  if (
    !now ||
    d.do !== 'close' ||
    d.kind !== 'market' ||
    d.market !== was.market ||
    d.share !== share ||
    d.orders ||
    d.stopTo ||
    d.targetTo ||
    d.price ||
    d.slip
  )
    return false;
  if (
    now.market !== was.market ||
    now.side !== was.side ||
    // It is unread for a moment after every fill, and that is no other trade.
    (now.openedAt !== was.openedAt && now.openedAt !== null && was.openedAt !== null) ||
    now.size !== was.size ||
    now.entry !== was.entry
  )
    return false;
  if (
    sealed.changed?.length ||
    v.problems.some((one) => !('code' in one && one.code === OVER_TIME)) ||
    (share !== '1' && v.removes?.length) ||
    !v.size ||
    cmp(v.size, '0') <= 0 ||
    !v.worst ||
    !v.price ||
    v.fee == null
  )
    return false;
  return share === '1'
    ? v.effect === 'closes' && cmp(v.size, was.size) === 0
    : v.effect === 'shrinks' && cmp(v.size, mul(was.size, '0.5', 'floor')) <= 0;
}

/** Before fees: what waiting orders would lose from their own price to the stop, once the market went through them. Null: nothing. */
export function waitingAtStop(orders: readonly Order[], stop?: Dec | null): Dec | null {
  if (!stop) return null;
  let sum = '0';
  for (const o of orders)
    if (o.price) {
      const lost = mul(o.side === 'buy' ? sub(stop, o.price) : sub(o.price, stop), waitingSize(o), 'half-up');
      if (cmp(lost, '0') < 0) sum = add(sum, lost);
    }
  return cmp(sum, '0') < 0 ? sum : null;
}
