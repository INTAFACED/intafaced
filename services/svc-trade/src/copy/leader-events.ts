import { decodeTimeCursor, type CopyLeaderListingState } from './leader-listing.js';

export type CopyLeaderEventKind = 'listing_edited' | 'strategy_version_changed' | 'suspended' | 'resumed' | 'delisted' | 'capacity_full';

export const LEADER_EVENT_KEYS = ['eventId', 'leaderRef', 'kind', 'occurredAt', 'detail'] as const;
export const LEADER_EVENTS_PAGE_KEYS = ['events', 'nextCursor'] as const;

export type LeaderEventDetail =
  | { readonly displayName: string; readonly recordKind: string; readonly strategyVersion: string | null }
  | { readonly strategyVersion: string | null }
  | { readonly state: 'suspended' | 'listed' | 'delisted' }
  | { readonly capacity: number };

export type LeaderEventRow = {
  readonly eventId: string;
  readonly leaderRef: string;
  readonly kind: CopyLeaderEventKind;
  readonly occurredAt: string;
  readonly detail: LeaderEventDetail;
};

export type LeaderEventsPage = {
  readonly events: readonly LeaderEventRow[];
  readonly nextCursor: string | null;
};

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

export function presentLeaderEvent(event: StoredLeaderEvent): LeaderEventRow {
  const row: LeaderEventRow = {
    eventId: event.eventId,
    leaderRef: event.leaderRef,
    kind: event.kind,
    occurredAt: event.occurredAt.toISOString(),
    detail: event.detail,
  };
  const keys = Object.keys(row);
  if (keys.length !== LEADER_EVENT_KEYS.length || LEADER_EVENT_KEYS.some((key) => !keys.includes(key))) {
    throw new Error('leader event left the allowlist');
  }
  return row;
}

export type EventCursor = { readonly occurredAt: Date; readonly eventId: string; readonly hasCursor: boolean };

export function decodeEventCursor(cursor: string | null | undefined): EventCursor {
  const decoded = decodeTimeCursor(cursor, 'followEvents');
  return decoded
    ? { occurredAt: decoded.at, eventId: decoded.id, hasCursor: true }
    : { occurredAt: new Date('9999-01-01T00:00:00.000Z'), eventId: 'ffffffff-ffff-ffff-ffff-ffffffffffff', hasCursor: false };
}
