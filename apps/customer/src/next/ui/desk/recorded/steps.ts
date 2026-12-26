/** Round prices for a recorded position, exact to the last figure. No React, so that a test can try all of it. */
import { abs, add, cmp, div, max, min, mul, sub, toStep } from '../../../base/dec.ts';
import { moved } from '../../../base/at-price.ts';
import type { Dec, Position } from '../../../plug.ts';
import type { ReplayScenarioPublic } from '../../../plug/replay.ts';

/** 1, 2, 5, 10, 20, 50 and so on, from a millionth up to a hundred thousand. */
const ROUND: readonly Dec[] = [
  '0.000001',
  '0.00001',
  '0.0001',
  '0.001',
  '0.01',
  '0.1',
  '1',
  '10',
  '100',
  '1000',
  '10000',
  '100000',
].flatMap((p) => [p, mul(p, '2', 'half-up'), mul(p, '5', 'half-up')]);
/** The first round step that is at least this much, and never finer than the market's own. */
export const roundUp = (least: Dec, finest: Dec): Dec =>
  ROUND.find((s) => cmp(s, least) >= 0 && cmp(s, finest) >= 0 && cmp(toStep(s, finest, 'floor'), s) === 0) ?? ROUND.at(-1)!;

const past = (r: Position, price: Dec): boolean =>
  r.liquidation !== null && (r.side === 'long' ? cmp(price, r.liquidation) <= 0 : cmp(price, r.liquidation) >= 0);

/** How far it is to the price that ends it. Where there is none, a hundredth of the price. */
const toEnd = (r: Position): Dec => (r.liquidation === null ? mul(r.mark, '0.01', 'ceil') : abs(sub(r.mark, r.liquidation)));
/**
 * How far around the price of now somebody looks. The recorded example is about the price that ends it. In the hour of a real account that one is often
 * a third of the price away, and ten minutes are about as much as the hour before them has moved.
 */
export function roomOf(s: ReplayScenarioPublic, r: Position): Dec {
  const candles = s.source === 'recorded' ? [] : (s.leadCandles.find((c) => c.symbol === r.market)?.candles ?? []);
  if (!candles.length) return toEnd(r);
  const high = candles.map((c) => c.highPrice).reduce(max),
    low = candles.map((c) => c.lowPrice).reduce(min);
  return min(toEnd(r), max(sub(high, low), mul(r.mark, '0.002', 'ceil')));
}
/** Within so much of the price somebody tries a stop on a live account: a fall of five in a hundred has to meet it on the way. */
export function liveRoom(r: Position): Dec {
  const near = mul(r.mark, '0.06', 'floor');
  return r.liquidation === null ? near : min(toEnd(r), near);
}

/** Where a first stop stands: about half way to the price that would end it all, at the roundest price that is still well away from both. */
export function firstStop(r: Position, finest: Dec, room = toEnd(r)): Dec | null {
  const end = r.side === 'long' ? sub(r.mark, room) : add(r.mark, room),
    middle = add(r.side === 'long' ? end : r.mark, mul(room, '0.5', 'half-up')),
    margin = mul(room, '0.25', 'half-up'),
    between = (at: Dec): boolean => cmp(abs(sub(at, r.mark)), room) < 0 && cmp(abs(sub(at, end)), room) < 0;
  for (const step of [...ROUND].reverse()) {
    if (cmp(step, finest) < 0) break;
    const at = toStep(middle, step, 'half-up');
    if (between(at) && cmp(abs(sub(at, r.mark)), margin) >= 0 && cmp(abs(sub(at, end)), margin) >= 0) return at;
  }
  return null;
}

export interface Rung {
  readonly price: Dec;
  /** What the open position shows at this price: before the fee of a close. */
  readonly profit: Dec;
  /** The exchange closes it here. */
  readonly ends?: true;
}
/**
 * What it is worth at every round price around the one of now, as many as there is room for: `above` from the highest down, `below` from now down.
 * The price that ends it is one of them, and nothing stands behind it.
 */
export function rungs(
  r: Position,
  count: number,
  finest: Dec,
  room = toEnd(r),
): { above: readonly Rung[]; below: readonly Rung[]; step: Dec } {
  const half = Math.max(2, Math.floor(count / 2)),
    step = roundUp(div(room, String(half - 1), 'ceil'), finest),
    // Its own open profit and the move from now, so an entry that was rounded for the eye changes nothing here.
    at = (price: Dec): Rung => ({ price, profit: add(r.profit, moved(r.side, r.size, r.mark, price)) }),
    first = toStep(r.mark, step, 'floor');
  const side = (up: boolean): Rung[] => {
    const out: Rung[] = [];
    for (let i = 0; out.length < half && i <= half + 1; i++) {
      const by = mul(step, String(up ? i + 1 : i), 'half-up'),
        price = up ? add(first, by) : sub(first, by);
      if (cmp(price, '0') <= 0) break;
      if (cmp(price, r.mark) === 0) continue;
      if (past(r, price)) {
        out.push({ ...at(r.liquidation!), ends: true });
        break;
      }
      out.push(at(price));
    }
    return out;
  };
  return { above: side(true).reverse(), below: side(false), step };
}
