import { useRef, useState } from 'react';
import { parseAmount } from '../../../../shared/money';
import type { VenuePosition } from '../../venue-api';
import type { futuresVenueCopy } from './venue-copy';
import { deskName } from '../../venue/desk-name';

type Side = 'buy' | 'sell';
type Held = Pick<VenuePosition, 'side' | 'size'>;
export type PositionRead = Held | 'none' | 'unread';
export interface ReviewedOrder {
  readonly side: Side;
  readonly size: string;
  readonly reduceOnly: boolean;
}
export type PositionEffect = 'opens' | 'adds' | 'shrinks' | 'closes' | 'turns' | 'trades';

export function positionEffect(order: ReviewedOrder, held: PositionRead): PositionEffect {
  if (held === 'unread') return 'trades';
  const holds = held === 'none' ? 0n : parseAmount(held.size);
  const against = held !== 'none' && holds > 0n && (held.side === 'long') !== (order.side === 'buy');
  if (order.reduceOnly && !against) return 'trades';
  if (holds <= 0n) return 'opens';
  if (!against) return 'adds';
  const size = parseAmount(order.size);
  if (size < holds) return 'shrinks';
  return size === holds || order.reduceOnly ? 'closes' : 'turns';
}

export function orderWords(t: ReturnType<typeof futuresVenueCopy.useCopy>['t'], effect: PositionEffect, side: Side, symbol: string) {
  if (effect === 'trades') return { does: t(`Does ${side}`, { symbol: deskName(symbol) }), confirm: t(`Confirm ${side}`) };
  const ordered = side === 'buy' ? 'long' : 'short';
  const position = effect === 'opens' || effect === 'adds' ? ordered : ordered === 'long' ? 'short' : 'long';
  return { does: t(`Does ${effect} ${position}`), confirm: t(`Confirm ${effect} ${position}`) };
}

export function useStatedEffect(review: object | null, order: ReviewedOrder | null, held: PositionRead) {
  const now = order ? positionEffect(order, held) : 'trades';
  const [stated, setStated] = useState<{ review: object; effect: PositionEffect } | null>(null);
  const [sent, setSent] = useState<object | null>(null);
  const said = review !== null && stated?.review === review ? stated.effect : now;
  if (review !== null && stated?.review !== review) setStated({ review, effect: now });
  const changed = review !== null && sent !== review && said !== 'trades' && now !== 'trades' && now !== said;
  const latest = useRef(changed);
  latest.current = changed;
  return {
    effect: said,
    changed,
    sent: review !== null && sent === review,
    changedNow: () => latest.current,
    sends: () => setSent(review),
    mayBeSentAgain: () => setSent(null),
  };
}
