import { add, dec, ratio, str, sub, times } from '../../../data/decimal';
import type { Order } from '../trade-api';

export type TriggerState =
  | { readonly kind: 'not-stop' }
  | { readonly kind: 'not-stated'; readonly stopPrice: string }
  | { readonly kind: 'waiting'; readonly stopPrice: string }
  | { readonly kind: 'not-recorded'; readonly stopPrice: string }
  | {
      readonly kind: 'fired';
      readonly stopPrice: string;
      readonly at: string;
      readonly by: 'last' | 'mark' | 'index';
      readonly referencePrice: string;
      readonly slippage: Slippage | 'not-filled' | 'unknown';
    };

export interface Slippage {
  readonly amount: string;
  readonly rate: string;
}

function slippageOf(side: Order['side'], stopPrice: string, average: string | null): Slippage | null {
  const stop = dec(stopPrice);
  const avg = dec(average);
  if (stop === null || avg === null || stop <= 0n) return null;
  const worse = side === 'sell' ? sub(stop, avg) : sub(avg, stop);
  const rate = ratio(worse, stop);
  return rate === null ? null : { amount: str(worse), rate: str(rate) };
}

export function fillsAverage(fills: readonly { readonly price: string; readonly amount: string }[], filled: string): string | null {
  const want = dec(filled);
  if (want === null || want <= 0n) return null;
  let quote = 0n;
  let base = 0n;
  for (const fill of fills) {
    const price = dec(fill.price);
    const amount = dec(fill.amount);
    if (price === null || amount === null) return null;
    quote = add(quote, times(price, amount));
    base = add(base, amount);
  }
  if (base !== want) return null;
  const average = ratio(quote, base);
  return average === null ? null : str(average);
}

export function orderTrigger(order: Order, terminal: boolean, average: string | null = order.average): TriggerState {
  if ((order.type !== 'stop_limit' && order.type !== 'stop') || !order.stopPrice) return { kind: 'not-stop' };
  const stopPrice = order.stopPrice;
  if (order.triggered === undefined) return { kind: 'not-stated', stopPrice };
  if (order.triggered === null) return terminal ? { kind: 'not-recorded', stopPrice } : { kind: 'waiting', stopPrice };
  const fired = order.triggered;
  return {
    kind: 'fired',
    stopPrice,
    at: fired.at,
    by: fired.by,
    referencePrice: fired.referencePrice,
    slippage: (dec(order.filled) ?? 0n) > 0n ? (slippageOf(order.side, stopPrice, average) ?? 'unknown') : 'not-filled',
  };
}
