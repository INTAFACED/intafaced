/** What a stop or a target can end, in one shape for every form and list: an open trade, or a coin somebody owns. */
import type { Danger, Dec, Draft, Exit, Fired, Guard, Known, MarketId, Owned, Position, Preview, Side } from '../plug.ts';
import { coverOf, forAll, several, unsureSays, type Cover } from './cover.ts';
import { add, cmp, mul, sub } from './dec.ts';
import { aheadAt, atStop, atTarget } from './exits.ts';
import { stopCap, stopNoun } from './stop-words.ts';
import { trailShown } from './trail.ts';

/** A cached position keeps its last prices but cannot certify today's exits. */
export const aged = (p: Position): Position => (p.guardsRead === 'known' ? { ...p, guardsRead: 'old' } : p);
export function positionsWithExits(k: Known<readonly Position[]>): readonly Position[] | null {
  return k.is === 'old' ? k.value.map(aged) : k.is === 'known' ? k.value : null;
}
export function coinsWithStops(k: Known<readonly Owned[]> | undefined): readonly Owned[] | null {
  return k?.is === 'old'
    ? k.value.map((o) => (o.stopsRead === 'known' ? { ...o, stopsRead: 'old' } : o))
    : k?.is === 'known'
      ? k.value
      : null;
}

export interface Held {
  readonly market: MarketId;
  /** A coin of theirs: nothing is borrowed, its stop is watched by our service and its target is a sale that waits. */
  readonly coin: boolean;
  readonly side: Side;
  readonly size: Dec;
  readonly value: Dec | null;
  /** Where they got in, or what one of the coin cost. */
  readonly entry: Dec | null;
  readonly leverage: Dec | null;
  /** How far the price is from liquidation, as a share. */
  readonly room?: Dec | null;
  readonly stop: Exit | null;
  readonly target: Exit | null;
  readonly guards?: readonly Guard[];
  /** Its stop fired and still has a part to go. */
  readonly fired?: Fired;
  /** The same of its take profit. */
  readonly targetFired?: Fired;
  /** A coin's stops that sold, while none stands. */
  readonly sold?: Owned['sold'];
  /** `unknown`: nobody may say "no stop". */
  readonly read: 'known' | 'old' | 'unknown';
}
export function heldIn(
  market: MarketId,
  { positions, owned }: { positions: readonly Position[] | null; owned: readonly Owned[] | null },
): Held | null {
  const p = positions?.find((x) => x.market === market);
  if (p)
    return {
      market,
      coin: false,
      side: p.side,
      size: p.size,
      value: p.value,
      entry: p.entry,
      leverage: p.leverage,
      room: p.room,
      stop: p.stop,
      target: p.target,
      ...(p.guards ? { guards: p.guards } : {}),
      ...(p.fired ? { fired: p.fired } : {}),
      ...(p.targetFired ? { targetFired: p.targetFired } : {}),
      read: p.guardsRead ?? 'unknown',
    };
  const o = owned?.find((x) => x.market === market);
  if (!o) return null;
  const { size, value, cost, stop, target, stopsRead, sold } = o;
  return {
    market,
    coin: true,
    side: 'long',
    size,
    value,
    entry: cost,
    leverage: null,
    stop,
    target,
    ...(sold ? { sold } : {}),
    read: stopsRead,
  };
}
/** How much of it its stop closes. */
const coverIn = ({ read, guards, ...h }: Held): Cover => coverOf({ ...h, guards: guards && [...guards], guardsRead: read });
/** A previous stop can still be drawn at its old price, but only a fresh read says what protects the position now. */
export function currentStop(p: Position | Held): Cover {
  const read = 'read' in p ? p.read : p.guardsRead;
  if (p.stop && read !== 'known') return { is: 'unread' };
  return 'read' in p ? coverIn(p) : coverOf(p);
}
/**
 * Its stops at the exchange, where they stand at several prices and close all of it together: the one the price meets first comes first. No one price says
 * what stands then, and what they lose is the sum of each at its own. Null: one price says it, or a part has none.
 */
export function splitStops(
  p: { side?: Side | undefined; stop?: Exit | null | undefined; guards?: readonly Guard[] | undefined } | null,
): readonly Guard[] | null {
  if (!p?.stop || !p.guards || !several({ guards: [...p.guards] }) || !forAll(p.stop) || p.stop.unsure === 'server') return null;
  return p.guards
    .filter((g) => g.kind === 'stop' && g.state === 'armed' && g.rests !== 'ours')
    .sort((a, b) => cmp(a.trigger, b.trigger) * (p.side === 'long' ? -1 : 1));
}
/** "284 XRP at 2.0000", and how it follows where it does. */
export const splitSays = (g: Guard, coin: string, size: (x: Dec) => string, price: (x: Dec) => string): string =>
  `${size(g.covers)} ${coin} at ${price(g.trigger)}${g.trail ? `, follows by ${trailShown(g.trail, price)}` : ''}`;
/** What the engine is asked about while nothing is changed: every stop counts where it stands. */
export const asItStands = (market: MarketId): Draft => ({ do: 'protect', market, stop: 'keep', target: 'keep' });
/**
 * Only a confirmed partial stop, or one that our server holds, makes the same price a change. An older price may still prefill the input.
 * `typed`: somebody named this price. Of several stops the form only begins at the first, and that price for all of it is a change once it is named.
 */
export function exitChange(p: Held | null, what: 'stop' | 'target', price: Dec | null, typed = true) {
  const previous = p?.[what]?.trigger;
  const cover = p && what === 'stop' ? currentStop(p) : null;
  // A coin's target is one of its orders: what is known of its stop says nothing about it.
  const stale = !!previous && (what === 'stop' ? cover?.is === 'unread' : !p?.coin && p?.read !== 'known');
  const part = cover?.is === 'part' ? cover : null;
  // The same price at the exchange is another stop than the one our server holds.
  const isServer = cover?.is === 'unsure' && cover.why === 'server';
  const split = what === 'stop' ? splitStops(p) : null;
  const changed = !!price && (split ? typed : !previous || !!part || isServer || cmp(price, previous) !== 0);
  const action =
    changed || !previous
      ? 'Review'
      : stale
        ? `${what === 'stop' ? stopCap(p?.side) : 'Take profit'} not checked`
        : split
          ? `${split.length} stop losses already set`
          : `${what === 'stop' ? stopCap(p?.side) : 'Take profit'} already set here`;
  return { part, split, changed, action, now: stale ? undefined : previous };
}
/** Whether its stops can be counted on: the risk reader checks which of them can fill before liquidation. What that costs is said only by `at-stops.ts`. */
export function stopRisk(p: Position, risks: Known<readonly Danger[]> | undefined) {
  const c = currentStop(p),
    d =
      risks?.is === 'known'
        ? risks.value.find(
            (x) =>
              !x.draft &&
              x.market === p.market &&
              (x.kind === 'stop' || x.kind === 'no stop' || x.kind === 'late stop' || x.kind === 'stop fired'),
          )
        : undefined;
  if (c.is === 'fired' || (d?.kind === 'stop fired' && p.fired)) return { is: 'fired' } as const;
  if (c.is === 'unread') return c;
  if (d?.kind === 'stop fired') return { is: 'unsafe', why: d.title ?? 'Its stop fired' } as const;
  if (c.is === 'none' || c.is === 'late') return c;
  // The risk reader calls the uncovered part "no stop" too. Its cost is the worst case, never the loss at this stop.
  const conditional = p.guards?.some((g) => g.kind === 'stop' && g.state === 'armed' && (g.limit != null || g.rests === 'ours'));
  if ((d?.kind === 'no stop' && (c.is === 'whole' || conditional)) || d?.kind === 'late stop')
    return { is: 'unsafe', why: d.title ?? d.words } as const;
  if (p.unread?.includes('liquidation')) return { is: 'unsafe', why: 'Its liquidation price isn’t known' } as const;
  if (d?.cost == null && conditional) return { is: 'unsafe', why: 'A stop may not fill' } as const;
  if (c.is === 'unsure') {
    const why = unsureSays(c, stopNoun(p.side));
    return { is: 'unsafe', why: why.charAt(0).toUpperCase() + why.slice(1) } as const;
  }
  return c;
}

/** What setting this end sends. The target of a coin is a sale at that price: the one that waits already, or a new one of all of it. */
export function endAt(h: Pick<Held, 'market' | 'coin' | 'target'>, what: 'stop' | 'target', price: Dec): Draft {
  if (what === 'stop') return { do: 'protect', market: h.market, stop: price, target: 'keep' };
  if (!h.coin) return { do: 'protect', market: h.market, stop: 'keep', target: price };
  return h.target
    ? { do: 'change order', orderId: h.target.orderId, price }
    : { do: 'close', market: h.market, share: '1', kind: 'limit', price };
}
/** What targets for a part make together, from now. The engine gives a sum only where they close all of it. Null: one of them isn't known. */
const partsAhead = (v: Preview | null | undefined): Dec | null =>
  v?.targets?.length && v.targets.every((one) => one.ahead && one.makes !== null) ? add(...v.targets.map((one) => one.makes!)) : null;
/** What it makes there. The sale of a coin against what it cost, where that is known. */
export function endMakes(h: Pick<Held, 'coin' | 'entry'>, what: 'stop' | 'target', v: Preview | null | undefined): Dec | null {
  if (what === 'stop') return atStop(v);
  if (!h.coin) return atTarget(v) ?? partsAhead(v);
  return v?.arrives && v.size && h.entry ? sub(v.arrives.amount, mul(v.size, h.entry, 'ceil')) : null;
}
/** `aheadAt` of this end. A coin has none: what it cost is known, or nothing is said. */
export const endAhead = (h: Pick<Held, 'coin'>, what: 'stop' | 'target', v: Preview | null | undefined): Dec | null =>
  h.coin ? null : (aheadAt(v, what) ?? (what === 'target' ? partsAhead(v) : null));
/** Its name on the screen: never "this trade makes", because what it made until now isn't in it. `short`: where one line is all there is. */
export const aheadSays = (makes: Dec | null, short = false): string =>
  `Estimated ${makes === null ? 'result' : cmp(makes, '0') < 0 ? 'loss' : 'gain'} from now${short ? '' : ', including the exit fee'}`;
