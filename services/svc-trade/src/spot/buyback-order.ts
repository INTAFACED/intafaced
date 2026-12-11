import { buybackOrderHoldAccount, formatAmount, orderHoldAccount, type AccountRef, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { stampAuthAttribution, requireAuthAttribution, type AuthAttribution } from './auth-attribution.js';
import { orderHoldIdempotencyKey } from './hold-outcome.js';
import { HOUSE_BUYBACK_USER_UUID } from './ids.js';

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

export function buybackAttribution(): AuthAttribution {
  return requireAuthAttribution(stampAuthAttribution({ sessionId: null, apiKeyId: HOUSE_BUYBACK_API_KEY_ID }));
}

export function holdAccountOf(order: { readonly id: string; readonly userId: string; readonly holdAsset: string }): AccountRef {
  return isBuybackUser(order.userId)
    ? buybackOrderHoldAccount(order.holdAsset, order.id)
    : orderHoldAccount(order.userId, order.holdAsset, order.id);
}

export function holdIdempotencyKeyOf(order: { readonly id: string; readonly userId: string }): string {
  return isBuybackUser(order.userId) ? `order.hold.buyback:${order.id}` : orderHoldIdempotencyKey(order.id);
}

export function buybackReleaseCall(order: { readonly id: string; readonly holdAsset: string }, amount: Amount): PostRecipeCall {
  return {
    recipe: 'buybackOrderHoldRelease',
    input: { orderId: order.id, quoteAsset: order.holdAsset, amount: formatAmount(amount), sequence: 0 },
  };
}
