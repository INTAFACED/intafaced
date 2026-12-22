import { marketMakerOrderHoldAccount, orderHoldAccount, type AccountRef } from '@intafaced/ledger-client';
import { orderHoldIdempotencyKey } from './hold-outcome.js';
import { HOUSE_MM_USER_UUID } from './ids.js';

export function isHouseMmUser(userId: string | null | undefined): boolean {
  return userId === HOUSE_MM_USER_UUID;
}

export function holdAccountOf(order: { readonly id: string; readonly userId: string; readonly holdAsset: string }): AccountRef {
  if (isHouseMmUser(order.userId)) return marketMakerOrderHoldAccount(order.holdAsset, order.id);
  return orderHoldAccount(order.userId, order.holdAsset, order.id);
}

export function holdIdempotencyKeyOf(order: { readonly id: string; readonly userId: string }): string {
  if (isHouseMmUser(order.userId)) return `order.hold.mm:${order.id}`;
  return orderHoldIdempotencyKey(order.id);
}
