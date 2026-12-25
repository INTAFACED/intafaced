import { useEffect, useRef } from 'react';
export { aged } from '../../base/held.ts';
import { bareOf, several } from '../../base/cover.ts';
import { add, cmp, isZero, sub, mul } from '../../base/dec.ts';
import type { Dec, Guard, Hold, Known, Order, Position, Preview, Reviewed } from '../../plug';

/** The exchange closes this position before its stop is reached: such a stop protects nothing. Unread or ruled out liquidation says nothing. */
export const tooLate = (p: Position, stop: string | null | undefined) =>
  !!stop && p.liquidation != null && !p.unread?.includes('liquidation') && cmp(stop, p.liquidation) * (p.side === 'long' ? 1 : -1) <= 0;
/** `all`: several exits, each for its own part, together cover the whole position. There is no single price for it then. */
export interface Cover {
  status: string;
  full: boolean;
  trigger?: Dec | undefined;
  all?: boolean;
}
const partOf = (p: Position, covered: Dec): string => `Partial · ${covered} of ${p.size}`;
/** The existence of an exit instruction does not tell us whether it is working. */
export function coverage(p: Position, kind: Guard['kind'] = 'stop'): Cover {
  const exit = p[kind];
  const orders = p.guards?.filter((g) => g.kind === kind);
  const active = orders?.filter((g) => g.state === 'armed');
  // Several resting stops may cover the same units. Only one price for the
  // entire size establishes full coverage without an allocation record: an
  // order that takes the old stop along leaves two at that price.
  const whole = active?.find((g) => cmp(add(...active.filter((x) => cmp(x.trigger, g.trigger) === 0).map((x) => x.covers)), p.size) >= 0);
  const trigger = orders ? whole?.trigger : exit?.trigger;
  if (p.guardsRead !== 'known') return { status: p.guardsRead === 'old' ? 'Check exits' : 'Unknown', full: false };
  if (orders?.some((g) => g.state === 'lost')) return { status: 'Lost ' + kind, full: false };
  if (!orders && kind === 'stop' && exit && tooLate(p, exit.trigger))
    return { status: 'After liquidation', full: false, trigger: exit.trigger };
  if (!orders && exit?.covers != null && cmp(exit.covers, '1') < 0) {
    return { status: partOf(p, sub(p.size, bareOf(exit, p.size))), full: false, trigger };
  }
  if (trigger && kind === 'stop' && tooLate(p, trigger)) return { status: 'After liquidation', full: false, trigger };
  if (trigger) return { status: 'Active', full: true, trigger };
  if (active?.length) {
    // An order that adds to a position brings a stop of its own size, and each closes its own part. One behind the liquidation closes nothing.
    const working = kind === 'stop' ? active.filter((g) => !tooLate(p, g.trigger)) : active;
    if (!working.length) return { status: 'After liquidation', full: false, trigger: active[0]!.trigger };
    const covers = add(...working.map((g) => g.covers));
    if (working.length > 1 && cmp(covers, p.size) >= 0) return { status: several(p, kind) + ' ' + kind + 's', full: false, all: true };
    return {
      status: partOf(p, covers),
      full: false,
      trigger: working.every((g) => cmp(g.trigger, working[0]!.trigger) === 0) ? working[0]!.trigger : undefined,
    };
  }
  if (orders?.some((g) => g.state === 'asked')) return { status: 'Unconfirmed', full: false };
  if (orders?.some((g) => g.state === 'waiting')) return { status: 'Waiting', full: false };
  return { status: kind === 'stop' && p.fired ? 'Stop fired' : 'No ' + kind, full: false };
}
const resting = (p: Position, kind: Guard['kind'] = 'stop') => p.guards?.filter((g) => g.kind === kind && g.state === 'armed') ?? [];
export { several };
/** Where a moved stop starts: at the one there is, or at the one the price meets first. Wherever it goes, it stands for the whole position
 * then, and takes the place of every other. Null: none stands, or nobody can say so. */
export function movable(p: Position): string | null {
  if (p.guardsRead !== 'known' || p.guards?.some((g) => g.kind === 'stop' && g.state === 'lost')) return null;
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
          ? kind === 'stop' && p.fired
            ? 'Stop fired'
            : 'No ' + kind
          : isZero(bareOf(p[kind], p.size))
            ? 'Active'
            : partOf(p, sub(p.size, bareOf(p[kind], p.size))),
      };
export function urgency(p: Position) {
  // A stop lost on fill must stay directly under its recovery action.
  if (p.guards?.some((g) => g.kind === 'stop' && g.state === 'lost')) return -1;
  if (p.room != null && cmp(p.room, '0.03') < 0) return 0;
  const stop = coverage(p);
  if (!stop.full && !stop.all) return 1;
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
export function lessAtStop(p: Position, next: string, result: string | null) {
  const current = coverage(p);
  // Several stops have no one price to compare. What they lose together has, once they cover everything.
  if (several(p)) {
    const was = current.full || current.all ? p.stop?.result : null;
    return was != null && result != null && cmp(was, result) > 0 ? { less: sub(was, result) } : null;
  }
  if (!current.full || !current.trigger || !p.stop || cmp(p.stop.trigger, current.trigger) !== 0) return null;
  if (cmp(next, current.trigger) * (p.side === 'long' ? 1 : -1) >= 0) return null;
  const previous = p.stop.result;
  return { less: result != null && previous != null && cmp(previous, result) > 0 ? sub(previous, result) : null };
}

/** The same against the stop that was read together with the review, where the page's own look at it is of a moment ago. */
export function lessThanStood({ side }: Position, stood: Preview['stood'], next: string, result: string | null) {
  if (!stood || cmp(next, stood.stop) * (side === 'long' ? 1 : -1) >= 0) return null;
  return { less: result != null && stood.makes != null && cmp(stood.makes, result) > 0 ? sub(stood.makes, result) : null };
}

/** A half that would round up to the whole position needs a separate press. Closing all of it takes its stop and target along: that is no surprise. */
export function sameReduction(sealed: Reviewed, was: Position, now: Position | undefined, share: '1' | '0.5') {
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
    v.problems.length ||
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

/** The rows can move as prices change. No market may disappear, replace another or be counted twice. */
export function sameOpenPositions(snapshot: readonly Position[], current: readonly Position[] | undefined): boolean {
  if (!snapshot.length || current?.length !== snapshot.length) return false;
  const byMarket = new Map(current.map((r) => [r.market, r]));
  return snapshot.every(({ market, side, size, entry, openedAt }) => {
    const now = byMarket.get(market);
    byMarket.delete(market);
    return !!now && now.side === side && now.size === size && now.openedAt === openedAt && cmp(now.entry, entry) === 0;
  });
}

// Close all also cancels resting entries in these markets. A newly placed order needs its own review.
export function restingEntries(positions: readonly Position[], orders: readonly Order[]): ReadonlySet<string> {
  const markets = new Set(positions.map((r) => r.market));
  return new Set(orders.filter((o) => !o.closesOnly && markets.has(o.market)).map((o) => JSON.stringify([o.market, o.id])));
}

export function sameCloseAllOrders(
  snapshot: { positions: readonly Position[]; resting: ReadonlySet<string> },
  orders: Known<readonly Order[]>,
  holds: Known<readonly Hold[]>,
): boolean {
  if (holds.is !== 'known' || holds.value.length || orders.is !== 'known') return false;
  const current = restingEntries(snapshot.positions, orders.value);
  return current.size === snapshot.resting.size && [...current].every((id) => snapshot.resting.has(id));
}

export function sameCloseAll(sealed: Reviewed, snapshot: readonly Position[], current: readonly Position[] | undefined): boolean {
  const { draft, preview } = sealed;
  if (draft.do !== 'close all' || draft.only || draft.except || sealed.changed?.length || preview.problems.length) return false;
  if (/account can['’]t be read right now|this is how it was at/i.test(sealed.words)) return false;
  if (preview.fee == null || !preview.closes || preview.closes.length !== snapshot.length || !sameOpenPositions(snapshot, current))
    return false;
  // The exchange can have read a different set from the desk, or accepted only some of the markets.
  const reviewed = new Map(preview.closes.map((r) => [r.market, r]));
  return snapshot.every(({ market, size, side }) => {
    const closing = reviewed.get(market);
    return closing?.side === side && cmp(closing.size, size) === 0;
  });
}

/** Before fees: what waiting orders would lose from their own price to the stop, once the market went through them. Null: nothing. */
export function waitingAtStop(orders: readonly Order[], stop?: Dec | null): Dec | null {
  if (!stop) return null;
  let sum = '0';
  for (const o of orders)
    if (o.price) {
      const lost = mul(o.side === 'buy' ? sub(stop, o.price) : sub(o.price, stop), sub(o.size, o.filled), 'half-up');
      if (cmp(lost, '0') < 0) sum = add(sum, lost);
    }
  return cmp(sum, '0') < 0 ? sum : null;
}
