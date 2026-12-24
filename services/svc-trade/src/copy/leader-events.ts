import { type CopyLeaderListingState } from './leader-listing.js';

export type CopyLeaderEventKind = 'listing_edited' | 'strategy_version_changed' | 'suspended' | 'resumed' | 'delisted' | 'capacity_full';

export type LeaderEventDetail =
  | { readonly displayName: string; readonly recordKind: string; readonly strategyVersion: string | null }
  | { readonly strategyVersion: string | null }
  | { readonly state: 'suspended' | 'listed' | 'delisted' }
  | { readonly capacity: number };

export type StoredLeaderEvent = {
  readonly eventId: string;
  readonly leaderRef: string;
  readonly kind: CopyLeaderEventKind;
  readonly occurredAt: Date;
  readonly detail: LeaderEventDetail;
};

export function stateChangeEvent(
  from: CopyLeaderListingState,
  to: CopyLeaderListingState,
): { readonly kind: CopyLeaderEventKind; readonly detail: LeaderEventDetail } | null {
  if (from === to) return null;
  if (to === 'suspended' || to === 'delisted') return { kind: to, detail: { state: to } };
  if (to === 'listed' && (from === 'suspended' || from === 'delisted')) return { kind: 'resumed', detail: { state: 'listed' } };
  return null;
}
