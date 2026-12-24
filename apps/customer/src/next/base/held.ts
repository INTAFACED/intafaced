/** What a stop or a target can end, in one shape for every form and list: an open trade, or a coin somebody owns. */
import type { Dec, Draft, Exit, Fired, MarketId, Owned, Position, Preview, Side } from '../plug.ts';
import { mul, sub } from './dec.ts';
import { atStop, atTarget } from './exits.ts';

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
  readonly stop: Exit | null;
  readonly target: Exit | null;
  /** Its stop fired and still has a part to go. */
  readonly fired?: Fired;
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
      stop: p.stop,
      target: p.target,
      ...(p.fired ? { fired: p.fired } : {}),
      read: p.guardsRead ?? 'unknown',
    };
  const o = owned?.find((x) => x.market === market);
  if (!o) return null;
  const { size, value, cost, stop, target, stopsRead } = o;
  return { market, coin: true, side: 'long', size, value, entry: cost, leverage: null, stop, target, read: stopsRead };
}
/** What setting this end sends. The target of a coin is a sale at that price: the one that waits already, or a new one of all of it. */
export function endAt(h: Pick<Held, 'market' | 'coin' | 'target'>, what: 'stop' | 'target', price: Dec): Draft {
  if (what === 'stop') return { do: 'protect', market: h.market, stop: price, target: 'keep' };
  if (!h.coin) return { do: 'protect', market: h.market, stop: 'keep', target: price };
  return h.target
    ? { do: 'change order', orderId: h.target.orderId, price }
    : { do: 'close', market: h.market, share: '1', kind: 'limit', price };
}
/** What it makes there. The sale of a coin against what it cost, where that is known. */
export function endMakes(h: Pick<Held, 'coin' | 'entry'>, what: 'stop' | 'target', v: Preview | null | undefined): Dec | null {
  if (what === 'stop') return atStop(v);
  if (!h.coin) return atTarget(v);
  return v?.arrives && v.size && h.entry ? sub(v.arrives.amount, mul(v.size, h.entry, 'ceil')) : null;
}
/** Where nobody can read how the trade began: what it still gains or loses from the price of now to there. Null where `endMakes` says it, or nobody knows. */
export const endAhead = (h: Pick<Held, 'coin' | 'entry'>, what: 'stop' | 'target', v: Preview | null | undefined): Dec | null =>
  h.coin || endMakes(h, what, v) ? null : ((what === 'stop' ? v?.aheadIfStop : v?.aheadIfTarget) ?? null);
/** Its name on the screen: never "this trade makes", because what it made until now isn't in it. */
export const AHEAD_SAYS = { stop: 'If it fires, from now on', target: 'If it gets there, from now on' } as const;
