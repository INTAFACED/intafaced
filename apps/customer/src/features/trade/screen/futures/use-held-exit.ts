import { useState } from 'react';
import { useWhenSet } from '../../../../shared/outside';
import type { VenueOrder } from '../../venue-api';
import { samePrice } from './exit-figures';

export interface HeldExit {
  readonly symbol: string;
  readonly role: 'stop_loss' | 'take_profit';
  readonly price: string;
}

export function useHeldExit(held: HeldExit | null, openOrders: readonly VenueOrder[] | null, onGone: () => void): boolean {
  const [seen, setSeen] = useState<HeldExit | null>(null);
  const rests =
    held !== null &&
    !!openOrders?.some(
      (o) =>
        o.symbol === held.symbol &&
        o.trigger?.state === 'waiting' &&
        o.trigger.role === held.role &&
        samePrice(held.price, o.trigger.price),
    );
  useWhenSet(rests && seen !== held ? held : null, setSeen);
  useWhenSet(openOrders && !rests && seen === held ? held : null, onGone);
  return rests;
}
