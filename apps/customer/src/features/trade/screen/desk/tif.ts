import type { Draft, Order } from '../../trade-api';
import { SPOT_ORDER_TYPE_SEND, SPOT_REFUSED_ORDER_TYPES, type SpotTimeInForce } from '@intafaced/contracts/spot-order-types';
import { scaled, type OrderType } from './order-math';

export type Tif = SpotTimeInForce;

export const tifsFor = (type: OrderType): readonly Tif[] => SPOT_ORDER_TYPE_SEND[type].timeInForce;

export const tifFor = (type: OrderType, tif: Tif): Tif => (tifsFor(type).includes(tif) ? tif : (tifsFor(type)[0] ?? 'GTC'));

export function tifFields(tif: Tif, expireAt?: string): Pick<Draft, 'timeInForce' | 'postOnly' | 'expireAt'> {
  if (tif === 'PO') return { timeInForce: 'PO', postOnly: true };
  return tif === 'GTD' && expireAt ? { timeInForce: 'GTD', postOnly: false, expireAt } : { timeInForce: tif, postOnly: false };
}

export function expiryOf(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const at = new Date(local);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export const expiryIsFuture = (local: string, nowMs: number): boolean => {
  const at = expiryOf(local);
  return at !== null && Date.parse(at) > nowMs;
};

export type TifLabelKey =
  'Tif GTC' | 'Tif GTD' | 'Tif bracket resting' | 'Tif PO' | 'Tif IOC' | 'Tif FOK' | 'Tif market standard' | 'Tif market FOK';
export type TifHelpKey = `${TifLabelKey} help`;

export function tifLabelKey(type: OrderType, tif: Tif): TifLabelKey {
  if ((type === 'bracket' || type === 'oto') && tif === 'GTC') return 'Tif bracket resting';
  if (type === 'market') return tif === 'FOK' ? 'Tif market FOK' : 'Tif market standard';
  return tif === 'GTD' ? 'Tif GTD' : tif === 'PO' ? 'Tif PO' : tif === 'IOC' ? 'Tif IOC' : tif === 'FOK' ? 'Tif FOK' : 'Tif GTC';
}

export const tifOfDraft = (draft: Pick<Draft, 'timeInForce' | 'postOnly'>): Tif =>
  draft.postOnly || draft.timeInForce === 'PO' ? 'PO' : draft.timeInForce;

const REFUSED_KEY = { trailing_stop: 'trailingStop' } as const;
export const UNSUPPORTED_TYPES = SPOT_REFUSED_ORDER_TYPES.map((id) => REFUSED_KEY[id]);
export type UnsupportedType = (typeof REFUSED_KEY)[keyof typeof REFUSED_KEY];

export const TYPE_TAB_KEY = {
  limit: 'Limit',
  stop_limit: 'Order type stopLimit',
  stop_market: 'Order type stopMarket',
  oco: 'Order type oco',
  bracket: 'Order type bracket',
  oto: 'Order type oto',
  market: 'Market',
} as const satisfies Record<OrderType, string>;

export const REFUSED_TAB_KEY = { trailingStop: 'Order type trailingStop' } as const satisfies Record<UnsupportedType, string>;

export const REFUSED_NAME_KEY = Object.fromEntries(SPOT_REFUSED_ORDER_TYPES.map((id) => [id, REFUSED_TAB_KEY[REFUSED_KEY[id]]])) as Record<
  (typeof SPOT_REFUSED_ORDER_TYPES)[number],
  (typeof REFUSED_TAB_KEY)[UnsupportedType]
>;

export function orderTag(order: Pick<Order, 'timeInForce' | 'postOnly'>): 'PO' | 'IOC' | 'FOK' | 'GTD' | 'GTT' | null {
  if (order.postOnly || order.timeInForce === 'PO') return 'PO';
  if (order.timeInForce === 'IOC' || order.timeInForce === 'FOK' || order.timeInForce === 'GTD' || order.timeInForce === 'GTT')
    return order.timeInForce;
  return null;
}

export type Outcome =
  | { kind: 'filled' }
  | { kind: 'resting' }
  | { kind: 'partCancelled' }
  | { kind: 'noFill'; tif: Tif }
  | { kind: 'rejected'; tif: Tif }
  | { kind: 'done' };

export function outcomeOf(order: Pick<Order, 'status' | 'filled' | 'remaining'>, tif: Tif): Outcome {
  const filled = scaled(order.filled) ?? 0n;
  const remaining = scaled(order.remaining) ?? 0n;
  if (order.status === 'open') return { kind: 'resting' };
  if (order.status === 'rejected') return { kind: 'rejected', tif };
  if (order.status === 'closed' && remaining === 0n && filled > 0n) return { kind: 'filled' };
  if (filled === 0n) return { kind: 'noFill', tif };
  if (remaining > 0n) return { kind: 'partCancelled' };
  return { kind: 'done' };
}
