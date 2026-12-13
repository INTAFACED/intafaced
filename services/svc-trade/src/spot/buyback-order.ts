import { buybackOrderHoldAccount, marketMakerOrderHoldAccount, orderHoldAccount, type AccountRef } from '@intafaced/ledger-client';
import { stampAuthAttribution, requireAuthAttribution, type AuthAttribution } from './auth-attribution.js';
import { orderHoldIdempotencyKey } from './hold-outcome.js';
import { HOUSE_BUYBACK_USER_UUID, HOUSE_MM_USER_UUID } from './ids.js';

export { HOUSE_BUYBACK_USER_UUID };

export const BUYBACK_MATCHING_ACCOUNT_ID = 'house:buyback';

const HOUSE_BUYBACK_API_KEY_ID = 'house-buyback' as const;

export const BUYBACK_CALLER = 'svc-token' as const;

export const BUYBACK_HOUSE_MAKER = 'trade.buyback_house_maker' as const;
export const BUYBACK_INVALID = 'trade.buyback_invalid' as const;
export const BUYBACK_IN_FLIGHT = 'trade.buyback_in_flight' as const;
export const BUYBACK_CONFLICT = 'trade.buyback_conflict' as const;
export const BUYBACK_BOOK_UNREADABLE = 'trade.buyback_book_unreadable' as const;

export function isBuybackUser(userId: string | null | undefined): boolean {
  return userId === HOUSE_BUYBACK_USER_UUID;
}

export function isHouseMmUser(userId: string | null | undefined): boolean {
  return userId === HOUSE_MM_USER_UUID;
}

export function buybackAttribution(): AuthAttribution {
  return requireAuthAttribution(stampAuthAttribution({ sessionId: null, apiKeyId: HOUSE_BUYBACK_API_KEY_ID }));
}

export function holdAccountOf(order: { readonly id: string; readonly userId: string; readonly holdAsset: string }): AccountRef {
  if (isBuybackUser(order.userId)) return buybackOrderHoldAccount(order.holdAsset, order.id);
  if (isHouseMmUser(order.userId)) return marketMakerOrderHoldAccount(order.holdAsset, order.id);
  return orderHoldAccount(order.userId, order.holdAsset, order.id);
}

export function holdIdempotencyKeyOf(order: { readonly id: string; readonly userId: string }): string {
  if (isBuybackUser(order.userId)) return `order.hold.buyback:${order.id}`;
  if (isHouseMmUser(order.userId)) return `order.hold.mm:${order.id}`;
  return orderHoldIdempotencyKey(order.id);
}
