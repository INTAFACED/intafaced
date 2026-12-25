/**
 * Incremental append-only history cache for venue fills and funding payments (`project-state#5640`).
 *
 * Eliminates duplicate full-history downloads when full-history (`all`) and recent (`7d`) readers
 * mount together or sequentially, and turns steady-state 2s/15s/10m polls into tiny watermark deltas
 * whose `since` query string stays byte-for-byte identical while unchanged (preserving ETag 304).
 */
import type { ApiResult } from '../../shared/api';

export interface HistoryEnvelope<T> {
  readonly value: T[];
  readonly asOf: string;
  readonly venueId?: string;
  readonly account?: string;
}

export interface HistoryCaller {
  readonly id: 'all' | 'recent';
  readonly floorMs: number;
  readonly reuseWindowMs: number;
}

export interface IncrementalHistoryOptions<T, Source> {
  readonly idOf: (row: T) => string;
  readonly timeOf: (row: T) => number;
  readonly overlapMs: number;
  readonly fetch: (source: Source, owner: string, sinceIso: string, signal: AbortSignal) => Promise<ApiResult<HistoryEnvelope<T>>>;
  /** Optional merge hook when an existing row id is seen again (e.g. preserving a previously resolved fill `origin`). */
  readonly mergeRow?: (prev: T, next: T) => T;
  readonly userId: () => string | null;
  readonly venueId: () => string | null;
  readonly turn: (owner: string) => number;
  readonly standing: (owner: string) => string | null;
  readonly onAccountClear?: (clear: (ownerLower: string) => () => void) => void;
  readonly now?: () => number;
}

export interface IncrementalHistory<T, Source> {
  load(source: Source, owner: string, caller: HistoryCaller, signal: AbortSignal): Promise<ApiResult<HistoryEnvelope<T>>>;
  /** Drops accumulated state and aborts in-flight requests for `owner` (e.g. when older copied history arrives). */
  reset(owner?: string): void;
}

interface SharedFlight<T> {
  readonly generation: number;
  sinceMs: number;
  waiters: number;
  readonly controller: AbortController;
  promise: Promise<ApiResult<HistoryEnvelope<T>>>;
}

interface HistoryState<T> {
  readonly ownerLower: string;
  readonly user: string;
  turn: number;
  venueId: string | null;
  standing: string | null;
  coveredFrom: number | null;
  highWaterMarkMs: number | null;
  byId: Map<string, T>;
  sortedAll: T[] | null;
  slices: Map<number, T[]>;
  fetchSeq: number;
  lastFetchedAt: number;
  lastEnvelope: Omit<HistoryEnvelope<T>, 'value'> | null;
  seenByCaller: Map<string, number>;
  pending: SharedFlight<T> | null;
  flights: Set<SharedFlight<T>>;
  generation: number;
}

const MAX_STORED_ACCOUNTS = 8;
const ABORTED: ApiResult<never> = { ok: false, reason: 'aborted', message: '' };

function sameRecord(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA);
  const keysB = Object.keys(recB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
    const valA = recA[key];
    const valB = recB[key];
    if (typeof valA === 'object' && valA !== null) return false;
    if (!Object.is(valA, valB)) return false;
  }
  return true;
}

function awaitShared<T>(flight: SharedFlight<T>, signal: AbortSignal): Promise<ApiResult<HistoryEnvelope<T>>> {
  if (signal.aborted) return Promise.resolve(ABORTED);
  flight.waiters += 1;
  return new Promise<ApiResult<HistoryEnvelope<T>>>((resolve) => {
    let settled = false;
    const finish = (result: ApiResult<HistoryEnvelope<T>>) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => {
      if (settled) return;
      flight.waiters -= 1;
      if (flight.waiters === 0) flight.controller.abort();
      finish(ABORTED);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void flight.promise.then((result) => {
      if (settled) return;
      flight.waiters -= 1;
      finish(result);
    });
  });
}

export function createIncrementalHistory<T, Source>({
  idOf,
  timeOf,
  overlapMs,
  fetch,
  mergeRow,
  userId,
  venueId,
  turn,
  standing,
  onAccountClear,
  now = Date.now,
}: IncrementalHistoryOptions<T, Source>): IncrementalHistory<T, Source> {
  const states = new Map<string, HistoryState<T>>();

  function clearState(state: HistoryState<T>, nextTurn: number, nextVenueId: string | null, nextStanding: string | null): void {
    state.generation += 1;
    state.turn = nextTurn;
    state.venueId = nextVenueId;
    state.standing = nextStanding;
    state.coveredFrom = null;
    state.highWaterMarkMs = null;
    state.byId.clear();
    state.sortedAll = null;
    state.slices.clear();
    state.fetchSeq = 0;
    state.lastFetchedAt = 0;
    state.lastEnvelope = null;
    state.seenByCaller.clear();
    if (state.pending) {
      state.pending.controller.abort();
      state.pending = null;
    }
    for (const flight of state.flights) flight.controller.abort();
    state.flights.clear();
  }

  function resetOwner(owner?: string): void {
    if (owner === undefined) {
      for (const state of states.values()) clearState(state, state.turn, null, null);
      states.clear();
      return;
    }
    const ownerLower = owner.toLowerCase();
    for (const [key, state] of states) {
      if (state.ownerLower !== ownerLower) continue;
      clearState(state, turn(ownerLower), venueId(), standing(ownerLower));
      states.delete(key);
    }
  }

  onAccountClear?.((ownerLower) => {
    resetOwner(ownerLower);
    return () => undefined;
  });

  function stateFor(owner: string): HistoryState<T> {
    const ownerLower = owner.toLowerCase();
    const user = userId() ?? '';
    const key = `${user}:${ownerLower}`;
    const currentTurn = turn(ownerLower);
    const currentVenueId = venueId();
    const currentStanding = standing(ownerLower);

    const existing = states.get(key);
    if (existing) {
      // Refresh LRU order
      states.delete(key);
      states.set(key, existing);
      const turnChanged = existing.turn !== currentTurn;
      const venueChanged = existing.venueId !== null && currentVenueId !== null && existing.venueId !== currentVenueId;
      const standingChanged = existing.standing !== null && currentStanding !== null && existing.standing !== currentStanding;
      if (turnChanged || venueChanged || standingChanged) {
        clearState(existing, currentTurn, currentVenueId, currentStanding);
      } else {
        if (existing.venueId === null && currentVenueId !== null) existing.venueId = currentVenueId;
        if (existing.standing === null && currentStanding !== null) existing.standing = currentStanding;
      }
      return existing;
    }

    if (states.size >= MAX_STORED_ACCOUNTS) {
      for (const [oldKey, oldState] of states) {
        if (oldState.pending === null && oldState.flights.size === 0) {
          states.delete(oldKey);
          if (states.size < MAX_STORED_ACCOUNTS) break;
        }
      }
    }

    const created: HistoryState<T> = {
      ownerLower,
      user,
      turn: currentTurn,
      venueId: currentVenueId,
      standing: currentStanding,
      coveredFrom: null,
      highWaterMarkMs: null,
      byId: new Map(),
      sortedAll: null,
      slices: new Map(),
      fetchSeq: 0,
      lastFetchedAt: 0,
      lastEnvelope: null,
      seenByCaller: new Map(),
      pending: null,
      flights: new Set(),
      generation: 0,
    };
    states.set(key, created);
    return created;
  }

  function safeTime(row: T): number {
    const ts = timeOf(row);
    return Number.isFinite(ts) ? ts : 0;
  }

  function sortedAllOf(state: HistoryState<T>): T[] {
    if (state.sortedAll === null) {
      const rows = [...state.byId.values()];
      rows.sort((a, b) => safeTime(a) - safeTime(b));
      state.sortedAll = rows;
    }
    return state.sortedAll;
  }

  function sliceOf(state: HistoryState<T>, floorMs: number): T[] {
    if (floorMs <= 0) return sortedAllOf(state);
    let cached = state.slices.get(floorMs);
    if (!cached) {
      const all = sortedAllOf(state);
      cached = all.length === 0 || safeTime(all[0]!) >= floorMs ? all : all.filter((row) => safeTime(row) >= floorMs);
      state.slices.set(floorMs, cached);
    }
    return cached;
  }

  function effectiveSinceMs(state: HistoryState<T>, floorMs: number): number {
    if (state.coveredFrom === null || state.coveredFrom > floorMs) return floorMs;
    if (state.highWaterMarkMs === null) return floorMs;
    const overlapStart = Math.floor(Math.max(0, state.highWaterMarkMs - overlapMs) / 1000) * 1000;
    return Math.max(floorMs, overlapStart);
  }

  function envelopeOf(data: HistoryEnvelope<T>): Omit<HistoryEnvelope<T>, 'value'> {
    return {
      asOf: data.asOf,
      ...(data.venueId !== undefined ? { venueId: data.venueId } : {}),
      ...(data.account !== undefined ? { account: data.account } : {}),
    };
  }

  function mergeIntoState(state: HistoryState<T>, requestedSinceMs: number, data: HistoryEnvelope<T>): void {
    const respVenueId = data.venueId ?? null;
    const respAccount = data.account ?? null;
    const venueMismatch = state.venueId !== null && respVenueId !== null && state.venueId !== respVenueId;
    const accountMismatch = state.standing !== null && respAccount !== null && state.standing !== respAccount;
    if (venueMismatch || accountMismatch) {
      state.byId.clear();
      state.sortedAll = null;
      state.slices.clear();
      state.coveredFrom = null;
      state.highWaterMarkMs = null;
      state.seenByCaller.clear();
    }
    if (respVenueId !== null) state.venueId = respVenueId;
    if (respAccount !== null) state.standing = respAccount;

    let changed = false;
    // On a fresh full-history read that widens coverage to 0, preserve exact server order for ties while keeping any newer rows.
    if (requestedSinceMs === 0 && (state.coveredFrom === null || state.coveredFrom > 0) && state.byId.size > 0) {
      const prevMap = state.byId;
      const nextMap = new Map<string, T>();
      for (const raw of data.value) {
        const id = idOf(raw);
        const prev = prevMap.get(id);
        const merged = prev !== undefined && mergeRow ? mergeRow(prev, raw) : raw;
        const kept = prev !== undefined && sameRecord(prev, merged) ? prev : merged;
        nextMap.set(id, kept);
        const ts = timeOf(kept);
        if (Number.isFinite(ts) && (state.highWaterMarkMs === null || ts > state.highWaterMarkMs)) state.highWaterMarkMs = ts;
      }
      for (const [id, prev] of prevMap) {
        if (!nextMap.has(id)) nextMap.set(id, prev);
      }
      state.byId = nextMap;
      changed = true;
    } else {
      for (const raw of data.value) {
        const id = idOf(raw);
        const prev = state.byId.get(id);
        const merged = prev !== undefined && mergeRow ? mergeRow(prev, raw) : raw;
        if (prev === undefined) {
          state.byId.set(id, merged);
          changed = true;
        } else if (!sameRecord(prev, merged)) {
          state.byId.set(id, merged);
          changed = true;
        }
        const ts = timeOf(merged);
        if (Number.isFinite(ts) && (state.highWaterMarkMs === null || ts > state.highWaterMarkMs)) state.highWaterMarkMs = ts;
      }
    }

    if (changed) {
      state.sortedAll = null;
      state.slices.clear();
    }
    state.coveredFrom = state.coveredFrom === null ? requestedSinceMs : Math.min(state.coveredFrom, requestedSinceMs);
    state.fetchSeq += 1;
    state.lastFetchedAt = now();
    state.lastEnvelope = envelopeOf(data);
  }

  function findSupersetFlight(state: HistoryState<T>, gen: number, wantedSinceMs: number): SharedFlight<T> | null {
    for (const flight of state.flights) {
      if (flight.generation === gen && flight.sinceMs <= wantedSinceMs && !flight.controller.signal.aborted) return flight;
    }
    return null;
  }

  async function runFetch(
    source: Source,
    owner: string,
    state: HistoryState<T>,
    flight: SharedFlight<T>,
  ): Promise<ApiResult<HistoryEnvelope<T>>> {
    if (flight.waiters === 0 || flight.controller.signal.aborted || state.generation !== flight.generation) return ABORTED;
    const superset = findSupersetFlight(state, flight.generation, flight.sinceMs);
    if (superset) return awaitShared(superset, flight.controller.signal);

    state.flights.add(flight);
    try {
      const sinceIso = new Date(flight.sinceMs).toISOString();
      const res = await fetch(source, owner, sinceIso, flight.controller.signal);
      if (res.ok && state.generation === flight.generation) {
        mergeIntoState(state, flight.sinceMs, res.data);
      }
      return res;
    } catch (err) {
      if (flight.controller.signal.aborted) return ABORTED;
      return { ok: false, reason: 'unreachable', message: err instanceof Error ? err.message : '' };
    } finally {
      state.flights.delete(flight);
    }
  }

  async function load(source: Source, owner: string, caller: HistoryCaller, signal: AbortSignal): Promise<ApiResult<HistoryEnvelope<T>>> {
    if (signal.aborted) return ABORTED;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const state = stateFor(owner);
      const gen = state.generation;

      // First read by a caller (e.g. `readFills` mounting right after `allFills` resolved on Home):
      // adopt the fresh superset answer immediately without a redundant network round-trip.
      const callerSeen = state.seenByCaller.get(caller.id) ?? 0;
      const ageMs = now() - state.lastFetchedAt;
      if (
        callerSeen === 0 &&
        state.fetchSeq > 0 &&
        state.coveredFrom !== null &&
        state.coveredFrom <= caller.floorMs &&
        state.lastEnvelope !== null &&
        ageMs >= 0 &&
        ageMs < caller.reuseWindowMs
      ) {
        state.seenByCaller.set(caller.id, state.fetchSeq);
        return { ok: true, data: { ...state.lastEnvelope, value: sliceOf(state, caller.floorMs) } };
      }

      const wantedSinceMs = effectiveSinceMs(state, caller.floorMs);

      // Join an already in-flight superset HTTP request if one is running.
      let flight = findSupersetFlight(state, gen, wantedSinceMs);
      if (!flight) {
        // Coalesce same-tick callers (`all` + `recent` mounting together, or `reloadAllVenueReads`) in a single microtask.
        if (state.pending && state.pending.generation === gen && !state.pending.controller.signal.aborted) {
          state.pending.sinceMs = Math.min(state.pending.sinceMs, wantedSinceMs);
          flight = state.pending;
        } else {
          const batch: SharedFlight<T> = {
            generation: gen,
            sinceMs: wantedSinceMs,
            waiters: 0,
            controller: new AbortController(),
            promise: Promise.resolve(ABORTED),
          };
          batch.promise = Promise.resolve().then(() => {
            if (state.pending === batch) state.pending = null;
            return runFetch(source, owner, state, batch);
          });
          state.pending = batch;
          flight = batch;
        }
      }

      const res = await awaitShared(flight, signal);
      if (signal.aborted) return ABORTED;
      if (!res.ok) return res;
      if (state.generation !== gen) return ABORTED;

      // If a response-level venue/account mismatch reset coverage mid-flight on an incremental poll, retry once from `floorMs`.
      if (state.coveredFrom === null || state.coveredFrom > caller.floorMs) continue;

      state.seenByCaller.set(caller.id, state.fetchSeq);
      return { ok: true, data: { ...envelopeOf(res.data), value: sliceOf(state, caller.floorMs) } };
    }

    return ABORTED;
  }

  return { load, reset: resetOwner };
}
