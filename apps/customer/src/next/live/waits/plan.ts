/** What a waiting order prepares, as our service keeps it, and back. What the service can't keep is refused in words, never left out. */
import type { WaitFrame, WaitPlan } from '@intafaced/contracts/alert-wait';
import { compare, dec, ratio, str, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, Draft, Market, MarketId, Refused, Side } from '../../plug';
import { mul, parse, text, toStep, type Amount } from '../say/seen';
import type { Away, PriceWhen } from '../../plug/waits';

/** A position as this account holds it now. */
export interface Held {
  readonly market: MarketId;
  readonly side: Side;
  readonly size: Dec;
}

export const no = (refused: string, words: string): Refused => ({ refused: `next.wait_${refused}`, words });
export const KEPT = no('kept', 'That wasn’t saved, so it may still wait. Try again.');
const HUNDRED = dec('100')!;
const ONE = dec('1')!;

export const whenOf = (direction: 'above' | 'below', price: Dec, frame: WaitFrame | null): PriceWhen => {
  const way = direction === 'above' ? 'up' : 'down';
  return frame === null ? { is: 'touch', way, price } : { is: 'close', step: frame, way, price };
};

/** Never more than was agreed, also when the position grew since. Rounded up in the last digit, so that not one step is lost. */
function shareOf(percent: number, was: Dec | null, now: Dec | null): Dec {
  const share = ratio(BigInt(percent) * ONE, HUNDRED) ?? ZERO;
  const [then, size] = [dec(was), dec(now)];
  if (then === null || size === null || size <= then || size <= ZERO) return str(share);
  const agreed: Scaled = times(then, share);
  return str((agreed * ONE + size - 1n) / size);
}

/** Is this more than was agreed? `size`: what a review would really close. A size that nobody can name counts as more. */
export function isMore(plan: Extract<WaitPlan, { do: 'close' }>, was: Dec | null, size: Dec | null | undefined): boolean {
  const [then, closes] = [dec(was), dec(size)];
  const share = ratio(BigInt(plan.percent) * ONE, HUNDRED);
  return then === null || closes === null || share === null || closes > times(then, share);
}

/** The distances of a plan, for its words. */
export const awayOf = (plan: WaitPlan): Away =>
  plan.do === 'order' ? { ...(plan.stopAway ? { stop: plan.stopAway } : {}), ...(plan.targetAway ? { target: plan.targetAway } : {}) } : {};
/** So many percent of this price away from it, on a price the exchange takes. */
function awayFrom(price: Amount, percent: Dec, up: boolean, m: Market | null): Dec {
  const far = mul(price, parse(percent) / 100n),
    at = up ? price + far : price - far;
  return text(m ? toStep(m, at) : at);
}

/**
 * The order as the one review takes it. `now`: what the account holds in that market. `at`: the price there now, for a stop that was agreed as a distance.
 * Null: such a stop, and nobody knows the price, so there is no order yet. It never goes on without its stop.
 */
export function draftOf(
  plan: WaitPlan,
  was: Dec | null,
  now: Held | null,
  at: { readonly price: Amount | null; readonly market: Market | null } = { price: null, market: null },
): Draft | null {
  if (plan.do === 'close')
    return { do: 'close', market: plan.symbol, share: shareOf(plan.percent, was, now?.size ?? null), kind: 'market' };
  if (plan.do === 'stop') return { do: 'protect', market: plan.symbol, stop: plan.price, target: 'keep' };
  const size =
    'risk' in plan
      ? ({ in: 'risk', amount: plan.risk } as const)
      : 'size' in plan
        ? ({ in: 'base', amount: plan.size } as const)
        : ({ in: 'quote', amount: plan.value } as const);
  const from = plan.price ? parse(plan.price) : at.price,
    long = plan.side === 'buy';
  if ((plan.stopAway || plan.targetAway) && from === null) return null;
  return {
    do: 'open',
    market: plan.symbol,
    side: plan.side === 'buy' ? 'long' : 'short',
    size,
    kind: plan.price ? 'limit' : 'market',
    ...(plan.price ? { price: plan.price } : {}),
    stop: plan.stop ?? (plan.stopAway ? awayFrom(from!, plan.stopAway, !long, at.market) : 'none'),
    target: plan.target ?? (plan.targetAway ? awayFrom(from!, plan.targetAway, long, at.market) : 'none'),
  };
}

/** Is what this order is about still there? Undefined: nobody knows. An order that opens something needs nothing held. */
export function stillThere(plan: WaitPlan, positions: readonly Held[] | null): boolean | undefined {
  if (plan.do === 'order') return true;
  if (positions === null) return undefined;
  const one = positions.find((held) => held.market === plan.symbol);
  return one !== undefined && one.side === plan.side && compare(dec(one.size) ?? ZERO, ZERO) > 0;
}
