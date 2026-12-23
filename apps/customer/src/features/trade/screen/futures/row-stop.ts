import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { breakevenAt } from '@intafaced/venue-contracts';
import { add, dec, str, sub, times, type Scaled } from '../../../../data/decimal';
import type { ProtectionView, VenueFill, VenueOrder, VenuePosition } from '../../venue-api';
import { restingExits, samePrice, type FeeBasis } from './exit-figures';

type Held = Pick<VenuePosition, 'side'>;
export type Way = 'up' | 'down';

const STEP_OF_PRICE = dec('0.0002')!;
const OPENS_AT = dec('0.01')!;
const FAR = 10n;

/** Toward the price a stop closes sooner; away from it, it can lose more. */
const toward = ({ side }: Held): Way => (side === 'long' ? 'up' : 'down');
const away = ({ side }: Held): Way => (side === 'long' ? 'down' : 'up');

const onRule = (price: Scaled, tick: string, way: Way): string => (price <= 0n ? '0' : onVenuePriceRule(str(price), tick, way));

/** One press: the smallest 1, 2 or 5 that is worth a fiftieth of a percent, and never less than the market's tick. */
export function stepOf(price: string, tick: string): string | null {
  const [at, least] = [dec(price), dec(tick)];
  if (at === null || least === null || at <= 0n || least <= 0n) return null;
  const wanted = times(at, STEP_OF_PRICE);
  let size = 1n;
  while (size * 10n <= wanted) size *= 10n;
  const step = [size, size * 2n, size * 5n, size * 10n].find((one) => one >= wanted)!;
  return str(step > least ? step : least);
}

/** The price nearest the mark that a stop can still rest at without firing at once. */
export function nearestStop(position: Held & Pick<VenuePosition, 'markPrice'>, tick: string): string | null {
  const [mark, least] = [dec(position.markPrice), dec(tick)];
  if (mark === null || least === null || mark <= 0n || least <= 0n) return null;
  const back = away(position);
  const at = onRule(mark, tick, back);
  if (!samePrice(at, position.markPrice)) return dec(at)! > 0n ? at : null;
  for (let gap = least; gap < mark; gap *= 10n) {
    const next = onRule(back === 'down' ? sub(mark, gap) : add(mark, gap), tick, back);
    if (!samePrice(next, position.markPrice)) return dec(next)! > 0n ? next : null;
  }
  return null;
}

export function beyondPrice(position: Held & Pick<VenuePosition, 'markPrice'>, price: string): boolean | null {
  const [at, mark] = [dec(price), dec(position.markPrice)];
  if (at === null || mark === null || mark <= 0n) return null;
  return position.side === 'long' ? at >= mark : at <= mark;
}

function heldBack(position: VenuePosition, price: string, tick: string): string | null {
  const beyond = beyondPrice(position, price);
  return beyond === null ? null : beyond ? nearestStop(position, tick) : price;
}

export function stepped(position: VenuePosition, from: string, way: Way, far: boolean, tick: string): string | null {
  const [at, step] = [dec(from), dec(stepOf(position.markPrice, tick))];
  if (at === null || step === null) return null;
  const by = far ? step * FAR : step;
  const next = way === 'up' ? add(at, by) : sub(at, by);
  if (next <= 0n) return from;
  return heldBack(position, onRule(next, tick, way), tick);
}

export const canLoseMore = (position: Held, from: string | null, to: string): boolean => {
  const [was, now] = [dec(from), dec(to)];
  if (was === null || now === null) return false;
  return position.side === 'long' ? now < was : now > was;
};

export type At = { readonly ok: true; readonly price: string } | { readonly ok: false; readonly why: 'unread' | 'beyond' };

/** The entry with the fees both ways: a stop that fills there gives back what the trade cost. */
export function entryStop(position: VenuePosition, basis: FeeBasis | null, tick: string): At {
  const [size, entryPrice] = [dec(position.size), dec(position.entryPrice)];
  if (!basis?.ok || size === null || entryPrice === null) return { ok: false, why: 'unread' };
  const { openingFees, closeFeeBps } = basis;
  let exact: Scaled;
  try {
    exact = breakevenAt({ side: position.side, size, entryPrice, openingFees, closeFeeBps });
  } catch {
    return { ok: false, why: 'unread' };
  }
  const price = onRule(exact, tick, toward(position));
  const beyond = beyondPrice(position, price);
  if (beyond === null) return { ok: false, why: 'unread' };
  return beyond ? { ok: false, why: 'beyond' } : { ok: true, price };
}

export function atDistance(position: VenuePosition, distance: string | null, tick: string): string | null {
  const [mark, gap] = [dec(position.markPrice), dec(distance)];
  if (mark === null || gap === null || gap <= 0n) return null;
  const at = position.side === 'long' ? sub(mark, gap) : add(mark, gap);
  return at <= 0n ? null : heldBack(position, onRule(at, tick, away(position)), tick);
}

/** Where a first stop starts before anybody moves it: one percent from the price, or halfway to the liquidation when that is nearer. */
export function openingStopPrice(position: VenuePosition, tick: string): string | null {
  const mark = dec(position.markPrice);
  if (mark === null || mark <= 0n) return null;
  const liquidation = position.liquidationPrice.known ? dec(position.liquidationPrice.value) : null;
  const room = liquidation === null ? null : position.side === 'long' ? sub(mark, liquidation) : sub(liquidation, mark);
  const percent = times(mark, OPENS_AT);
  const gap = room !== null && room > 0n && room / 2n < percent ? room / 2n : percent;
  return atDistance(position, str(gap), tick);
}

export const pastLiquidation = (position: Held & Pick<VenuePosition, 'liquidationPrice'>, price: string): boolean => {
  const [at, liquidation] = [dec(price), position.liquidationPrice.known ? dec(position.liquidationPrice.value) : null];
  if (at === null || liquidation === null) return false;
  return position.side === 'long' ? at <= liquidation : at >= liquidation;
};

export type PickedStop = {
  readonly owner: string;
  readonly symbol: string;
  readonly side: VenuePosition['side'];
  readonly orderId: string | null;
  readonly from: string | null;
  readonly to: string;
};

export type Dropped = 'closed' | 'flipped' | 'filled' | 'cancelled' | 'gone' | 'moved' | 'exists';

/** Why a stop that is picked up can't be moved any more. A list that could not be read answers nothing: null, and the change stays. */
export function droppedBy(
  picked: PickedStop,
  {
    positions,
    resting,
    fills,
    protections,
  }: {
    readonly positions: readonly VenuePosition[] | null;
    readonly resting: readonly VenueOrder[] | null;
    readonly fills: readonly VenueFill[] | null;
    readonly protections: readonly ProtectionView[] | null;
  },
): Dropped | null {
  const sameId = (id: string | null | undefined) => !!id && id.toLowerCase() === picked.orderId?.toLowerCase();
  const held = positions?.find((one) => one.symbol === picked.symbol && (dec(one.size) ?? 0n) > 0n);
  if (positions !== null && held && held.side !== picked.side) return 'flipped';
  const filled = picked.orderId !== null && (fills?.some((one) => sameId(one.venueClientOrderId)) ?? false);
  if (filled) return 'filled';
  if (positions !== null && !held) return 'closed';
  if (resting === null || !held) return null;
  if (picked.orderId === null) return restingExits(held, resting, 'stop_loss').length > 0 ? 'exists' : null;
  const order = resting.find((one) => sameId(one.venueClientOrderId));
  if (order) return samePrice(order.trigger?.price, picked.from) ? null : 'moved';
  return protections?.some((one) => sameId(one.venueClientOrderId) && one.status === 'cancelled') ? 'cancelled' : 'gone';
}

/** The stop the price reaches first, first. */
export const nearestFirst = (position: Held, stops: readonly VenueOrder[]): VenueOrder[] =>
  [...stops].sort((a, b) => {
    const by = (dec(a.trigger?.price) ?? 0n) - (dec(b.trigger?.price) ?? 0n);
    const way = position.side === 'long' ? -by : by;
    return way < 0n ? -1 : way > 0n ? 1 : 0;
  });
