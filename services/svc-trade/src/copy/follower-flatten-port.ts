import { createHash } from 'node:crypto';
import { type Amount } from '@intafaced/ledger-client';
import { CopyError } from './errors.js';
import type { CopyFollowStore } from './follow-store.js';
import { followRelationshipState } from './copy-lifecycle.js';
import { COPY_MIRROR_CLIENT_ORDER_ID_MAX } from './auto-mirror-place.js';

export function copyFlattenClientOrderId(followId: string, marketSymbol: string): string {
  const readable = `copy-flatten:${followId}:${marketSymbol}`;
  if (readable.length <= COPY_MIRROR_CLIENT_ORDER_ID_MAX) return readable;
  return createHash('sha256').update(readable).digest('hex').slice(0, COPY_MIRROR_CLIENT_ORDER_ID_MAX);
}

export type Leg = {
  readonly symbol: string;
  readonly baseAsset: string;
  readonly qty: Amount;
};

export type PricedLeg = {
  readonly symbol: string;
  readonly marketId: string;
  readonly price: Amount;
};

export async function fenceNewIntent(store: CopyFollowStore, followId: string): Promise<void> {
  const follow = await store.getFollow(followId);
  if (!follow) {
    throw new CopyError('Follow not found', 'trade.copy_not_following');
  }
  const state = followRelationshipState(follow);
  if (state === 'STOPPING' || state === 'DETACHED') return;
  await store.saveFollow({ ...follow, relationshipState: 'STOPPING' });
}
