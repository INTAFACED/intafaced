import type { VenueSignature } from '@intafaced/venue-contracts';
import type { PreparedActionStore } from './prepared-action-store.js';

/** Signed and sent, and no answer came. Signed alone is an order that never left. */
export async function sentUnanswered(
  store: Pick<PreparedActionStore, 'signOnce' | 'claimSend' | 'maySend' | 'releaseSend'>,
  userId: string,
  key: string,
  signature: VenueSignature,
  at: Date,
): Promise<void> {
  const until = new Date(at.getTime() + 30_000);
  await store.signOnce(userId, key, signature, at);
  await store.claimSend(userId, key, { at, until });
  await store.maySend(userId, key, until);
  await store.releaseSend(userId, key, until);
}
