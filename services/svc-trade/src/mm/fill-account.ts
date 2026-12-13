import { HOUSE_MM_USER_UUID } from '../spot/ids.js';

export const MM_MATCHING_ACCOUNT_ID = 'house:market-maker';

export function recoverMatchingAccountId(input: { eventAccountId?: string | null; orderUserId?: string | null }): string {
  const fromEvent = (input.eventAccountId ?? '').trim();
  if (fromEvent === HOUSE_MM_USER_UUID) return MM_MATCHING_ACCOUNT_ID;
  if (fromEvent.length > 0) return fromEvent;
  const fromOrder = (input.orderUserId ?? '').trim();
  if (fromOrder === HOUSE_MM_USER_UUID) return MM_MATCHING_ACCOUNT_ID;
  return fromOrder;
}
