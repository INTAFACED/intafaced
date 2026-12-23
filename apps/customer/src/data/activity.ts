import { useMemo, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { callAs, type ApiClient } from '../shared/api';
import { BANK_ACTIVITY_LIST } from '@intafaced/contracts/bank-activity-procedures';
import { useSession } from '../features/session/session';
import { classifyFailure } from './poll';
import type { Source } from './source';
import type { Decimal, Loadable, Refused } from './types';
import { type ActivityKind, pageShape } from '@intafaced/contracts/customer-data-activity';
export { ACTIVITY_KINDS, type ActivityKind } from '@intafaced/contracts/customer-data-activity';

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  direction: 'in' | 'out';
  asset: string;
  amount: Decimal;
  postedAt: string;
  txId: string;
  counterparty: { handle: string } | null;
  spaceName: string | null;
  orderId?: string;
  paymentNote?: string;
  privateNote?: string;
  purchase?: true;
  reportDescription?: string;
  heldAt?: { label: string };
  address?: string;
  fees?: { fee: Decimal | null; networkFee: Decimal | null };
}

export interface ActivityPage {
  items: ActivityItem[];
  nextCursor: string | null;
}
const activityPageSchema = pageShape as unknown as z.ZodType<ActivityPage>;

export interface DeviceSend {
  ledgerTxId: string;
  handle: string | null;
}

export function withDeviceHandle<T extends Pick<ActivityItem, 'kind' | 'txId' | 'counterparty'>>(item: T, sent: readonly DeviceSend[]): T {
  if (item.kind !== 'transfer_out' || item.counterparty) return item;
  const match = sent.find((entry) => entry.handle && entry.ledgerTxId === item.txId);
  return match?.handle ? { ...item, counterparty: { handle: match.handle } } : item;
}
export function withDeviceHandles<T extends Pick<ActivityItem, 'kind' | 'txId' | 'counterparty'>>(
  items: readonly T[],
  sent: readonly DeviceSend[],
): T[] {
  return sent.length === 0 ? [...items] : items.map((item) => withDeviceHandle(item, sent));
}

export interface ActivityFeed {
  items: ActivityItem[];
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  loadMore: () => void;
  pageStarts?: readonly number[];
}

export interface ActivityOptions {
  assetId?: string;
  pageSize?: number;
  sort?: 'asc';
  accountId?: string;
  year?: number;
  address?: string;
}

const ACTIVITY_PAGE_SIZE = 50;

type State =
  | { phase: 'loading' }
  | ({ phase: 'refused' } & Refused)
  | { phase: 'error' }
  | {
      phase: 'ready';
      items: ActivityItem[];
      pageStarts: number[];
      cursor: string | null;
      loadingMore: boolean;
      moreFailed: boolean;
    };

export function createActivityFeed(api: ApiClient, options: ActivityOptions = {}, now: () => number = Date.now): Source<ActivityFeed> {
  const limit = Math.max(1, Math.min(200, Math.trunc(options.pageSize ?? ACTIVITY_PAGE_SIZE)));
  const listeners = new Set<() => void>();
  let state: State = { phase: 'loading' };
  let inflight: AbortController | null = null;
  let snapshot: Loadable<ActivityFeed> = { status: 'loading' };
  let asOf = 0;

  const publish = () => {
    snapshot = project();
    for (const listener of [...listeners]) listener();
  };

  function project(): Loadable<ActivityFeed> {
    switch (state.phase) {
      case 'loading':
        return { status: 'loading' };
      case 'refused':
        return { status: 'refused', code: state.code, ...(state.gap ? { gap: state.gap } : {}) };
      case 'error':
        return { status: 'error', retry: reload };
      case 'ready': {
        if (state.items.length === 0 && state.cursor === null) return { status: 'empty' };
        return {
          status: 'ready',
          asOf,
          data: {
            items: state.items,
            hasMore: state.cursor !== null,
            loadingMore: state.loadingMore,
            moreFailed: state.moreFailed,
            loadMore,
            pageStarts: state.pageStarts,
          },
        };
      }
    }
  }

  async function fetchPage(cursor: string | null): Promise<void> {
    const controller = new AbortController();
    inflight = controller;
    const input = {
      limit,
      ...(cursor ? { cursor } : {}),
      ...(options.assetId ? { assetId: options.assetId } : {}),
      ...(options.sort ? { sort: options.sort } : {}),
      ...(options.accountId ? { accountId: options.accountId } : {}),
      ...(options.year !== undefined ? { year: options.year } : {}),
      ...(options.address ? { address: options.address } : {}),
    };
    const result = await callAs(api, BANK_ACTIVITY_LIST, input, activityPageSchema, { signal: controller.signal });
    if (inflight !== controller || controller.signal.aborted) return;
    inflight = null;
    if (result.ok) {
      const seen = new Set(state.phase === 'ready' ? state.items.map((item) => item.id) : []);
      const fresh = result.data.items.filter((item) => !seen.has(item.id));
      asOf = now();
      const more = state.phase === 'ready' && cursor !== null;
      const kept = state.phase === 'ready' && more ? state : null;
      state = {
        phase: 'ready',
        items: kept ? [...kept.items, ...fresh] : fresh,
        pageStarts: kept ? (fresh.length > 0 ? [...kept.pageStarts, kept.items.length] : kept.pageStarts) : [0],
        cursor: result.data.nextCursor,
        loadingMore: false,
        moreFailed: false,
      };
      publish();
      return;
    }
    if (state.phase === 'ready' && cursor) {
      state = { ...state, loadingMore: false, moreFailed: true };
      publish();
      return;
    }
    const failure = classifyFailure(result);
    state = failure.kind === 'refused' ? { phase: 'refused', code: failure.code, gap: failure.gap } : { phase: 'error' };
    publish();
  }

  function reload() {
    inflight?.abort();
    inflight = null;
    state = { phase: 'loading' };
    publish();
    void fetchPage(null);
  }

  function loadMore() {
    if (state.phase !== 'ready' || state.cursor === null || state.loadingMore) return;
    const cursor = state.cursor;
    state = { ...state, loadingMore: true, moreFailed: false };
    publish();
    void fetchPage(cursor);
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (state.phase === 'loading' && inflight === null) void fetchPage(null);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && inflight) {
          inflight.abort();
          inflight = null;
          if (state.phase === 'ready' && state.loadingMore) state = { ...state, loadingMore: false };
        }
      };
    },
    getSnapshot: () => snapshot,
  };
}

export function useActivity(options: ActivityOptions = {}): Loadable<ActivityFeed> {
  const { api, userId } = useSession();
  const { assetId, pageSize, sort, accountId, year, address } = options;
  const source = useMemo(
    () => createActivityFeed(api, { assetId, pageSize, sort, accountId, year, address }),
    [api, userId, assetId, pageSize, sort, accountId, year, address],
  );
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}
