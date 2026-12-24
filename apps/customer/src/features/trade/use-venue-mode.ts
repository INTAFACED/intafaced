import { useCallback, useSyncExternalStore } from 'react';
import { isServiceNotConnected, type ApiClient, type ApiResult } from '../../shared/api';
import { useSession } from '../session';
import { noteVenueStatusFlight, venueApi, type VenueStatus } from './venue-api';

export type VenueMode =
  | { mode: 'off'; unread?: true }
  | { mode: 'checking'; retrying?: true }
  | { mode: 'on'; status: Exclude<VenueStatus, { enabled: false }>; reload: () => void; retrying?: true };

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;
const FRESH_MS = 15_000;

const isShut = (status: VenueStatus | null): boolean => status !== null && status.enabled && !status.available;

const isTransient = (result: ApiResult<VenueStatus>): boolean =>
  !result.ok && (result.reason === 'unreachable' || result.status === 429) && !isServiceNotConnected(result.code);

const isAbsent = (result: ApiResult<VenueStatus>): boolean =>
  result.ok || result.reason === 'not_mounted' || result.reason === 'not_supported' || isServiceNotConnected(result.code);

interface SharedEntry {
  readonly api: ApiClient;
  readonly venue: ReturnType<typeof venueApi>;
  readonly listeners: Set<() => void>;
  readonly reload: () => void;
  status: VenueStatus | null;
  settled: boolean;
  settledAt: number;
  retrying: boolean;
  unread: boolean;
  snapshot: VenueMode;
  misses: number;
  controller: AbortController | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  evictQueued: boolean;
}

const byApi = new WeakMap<ApiClient, Map<string, SharedEntry>>();
const OFF_SNAPSHOT: VenueMode = { mode: 'off' };
const CHECKING_SNAPSHOT: VenueMode = { mode: 'checking' };

function computeSnapshot(entry: SharedEntry): VenueMode {
  if (!entry.settled) return entry.retrying ? { mode: 'checking', retrying: true } : CHECKING_SNAPSHOT;
  if (entry.retrying) {
    return entry.status?.enabled
      ? { mode: 'on', status: entry.status, reload: entry.reload, retrying: true }
      : { mode: 'checking', retrying: true };
  }
  if (!entry.status || !entry.status.enabled) return entry.unread ? { mode: 'off', unread: true } : OFF_SNAPSHOT;
  return { mode: 'on', status: entry.status, reload: entry.reload };
}

function publish(entry: SharedEntry) {
  entry.snapshot = computeSnapshot(entry);
  for (const listener of Array.from(entry.listeners)) listener();
}

function stopWork(entry: SharedEntry) {
  entry.controller?.abort();
  entry.controller = null;
  clearTimeout(entry.timer);
  entry.timer = undefined;
}

function runRead(entry: SharedEntry) {
  if (entry.listeners.size === 0) return;
  stopWork(entry);
  const controller = new AbortController();
  entry.controller = controller;
  const pending = entry.venue.status(controller.signal);
  noteVenueStatusFlight(entry.api, pending);
  void pending.then((result) => {
    if (controller.signal.aborted || entry.controller !== controller) return;
    entry.controller = null;
    if (isTransient(result)) {
      const first = entry.misses === 0;
      entry.misses += 1;
      if (first) {
        entry.retrying = true;
        if (!entry.status?.enabled) entry.status = null;
        publish(entry);
      }
      scheduleRetry(entry);
      return;
    }
    const status = result.ok ? result.data : null;
    entry.status = status;
    entry.settled = true;
    entry.settledAt = Date.now();
    entry.retrying = false;
    entry.unread = !isAbsent(result);
    if (isShut(status)) {
      entry.misses += 1;
      publish(entry);
      scheduleRetry(entry);
      return;
    }
    entry.misses = 0;
    publish(entry);
  });
}

function scheduleRetry(entry: SharedEntry) {
  if (entry.listeners.size === 0) return;
  clearTimeout(entry.timer);
  const delay = RETRY_DELAYS_MS[Math.min(Math.max(entry.misses - 1, 0), RETRY_DELAYS_MS.length - 1)] ?? 15_000;
  entry.timer = setTimeout(() => {
    entry.timer = undefined;
    runRead(entry);
  }, delay);
}

function entryFor(api: ApiClient, userId: string): SharedEntry {
  let map = byApi.get(api);
  if (!map) {
    map = new Map();
    byApi.set(api, map);
  }
  let entry = map.get(userId);
  if (!entry) {
    const created: SharedEntry = {
      api,
      venue: venueApi(api),
      listeners: new Set(),
      reload: () => {
        created.misses = 0;
        runRead(created);
      },
      status: null,
      settled: false,
      settledAt: 0,
      retrying: false,
      unread: false,
      snapshot: CHECKING_SNAPSHOT,
      misses: 0,
      controller: null,
      timer: undefined,
      evictQueued: false,
    };
    map.set(userId, created);
    entry = created;
  }
  return entry;
}

export function askVenueModeAgain(api: ApiClient, userId: string | null): void {
  if (!userId) return;
  const entry = byApi.get(api)?.get(userId);
  if (!entry) return;
  stopWork(entry);
  entry.settled = false;
  entry.unread = false;
  entry.retrying = false;
  entry.misses = 0;
  publish(entry);
  if (entry.listeners.size > 0) runRead(entry);
}

const subscribeOff = () => () => undefined;
const snapshotOff = () => OFF_SNAPSHOT;

export function useVenueMode(skip = false): VenueMode {
  const { api, userId } = useSession();
  const active = Boolean(userId) && !skip;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!active || !userId) return subscribeOff();
      const entry = entryFor(api, userId);
      const wasEmpty = entry.listeners.size === 0;
      entry.evictQueued = false;
      entry.listeners.add(listener);
      const stale = entry.settled && Date.now() - entry.settledAt >= FRESH_MS;
      const needsRead =
        !entry.controller &&
        entry.timer === undefined &&
        (!entry.settled || entry.retrying || isShut(entry.status) || stale || (entry.unread && wasEmpty));
      if (needsRead) runRead(entry);
      return () => {
        entry.listeners.delete(listener);
        if (entry.listeners.size > 0) return;
        stopWork(entry);
        const healthy = entry.settled && !entry.unread && !entry.retrying && !isShut(entry.status);
        if (!healthy) {
          const map = byApi.get(api);
          if (map?.get(userId) === entry) map.delete(userId);
          return;
        }
        entry.evictQueued = true;
        queueMicrotask(() => {
          if (entry.evictQueued && entry.listeners.size === 0) {
            const map = byApi.get(api);
            if (map?.get(userId) === entry) map.delete(userId);
          }
        });
      };
    },
    [active, api, userId],
  );
  const snapshot = useCallback(() => {
    if (!active || !userId) return OFF_SNAPSHOT;
    return byApi.get(api)?.get(userId)?.snapshot ?? CHECKING_SNAPSHOT;
  }, [active, api, userId]);
  return useSyncExternalStore(active ? subscribe : subscribeOff, active ? snapshot : snapshotOff, snapshotOff);
}
