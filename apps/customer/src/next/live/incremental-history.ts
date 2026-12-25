/**
 * What happened to an account only grows, so a page that is open asks for the newest part of it and keeps the rest (`project-state#5640`).
 *
 * - Readers of the whole list and of its last week share one request and one set of rows.
 * - Between two whole reads only what is newer than the newest row, less `overlapMs`, is asked for. That `since` stays the same, letter for letter, while
 *   nothing happens, so the answer to it can be "unchanged" (304).
 * - A row can come late, or be told more about later, further back than that. So each reader reads its whole list again every `wholeEveryMs`, and that
 *   answer takes the place of what was kept.
 * - Every request has a number. What an older one says never replaces what a newer one said, and nothing of a request that was given up is kept.
 */
import type { ApiResult } from '../../shared/api';
import { share } from '../../shared/same-answer';
import { waits, waitsLike } from '../../shared/together';

export interface HistoryEnvelope<T> {
  readonly value: T[];
  readonly asOf: string;
  readonly venueId?: string;
  readonly account?: string;
}

export interface HistoryCaller {
  readonly id: 'all' | 'recent';
  readonly floorMs: number;
  /** A reader that asks for the first time takes an answer that is younger than this. */
  readonly reuseWindowMs: number;
  /** Its list is read whole again once the last whole read is this old. */
  readonly wholeEveryMs: number;
}

export interface IncrementalHistoryOptions<T, Source> {
  readonly idOf: (row: T) => string;
  readonly timeOf: (row: T) => number;
  readonly overlapMs: number;
  readonly fetch: (source: Source, owner: string, sinceIso: string, signal: AbortSignal) => Promise<ApiResult<HistoryEnvelope<T>>>;
  /** What a request that has to be asked again is asked with: the sign-in of that moment, never the one of whoever was there before. */
  readonly sourceNow: () => Source;
  /** What stays of a row that is told again (a fill's `origin` that was known once). */
  readonly mergeRow?: (prev: T, next: T) => T;
  readonly userId: () => string | null;
  readonly venueId: () => string | null;
  readonly turn: (owner: string) => number;
  readonly standing: (owner: string) => string | null;
  readonly now?: () => number;
}

export interface IncrementalHistory<T, Source> {
  load(source: Source, owner: string, caller: HistoryCaller, signal: AbortSignal): Promise<ApiResult<HistoryEnvelope<T>>>;
  /** Forgets what is kept about `owner`, or about everybody. Whoever is waiting for an answer gets one that was asked for after this. */
  reset(owner?: string): void;
}

type Loaded<T> = ApiResult<HistoryEnvelope<T>>;

interface Flight<T> {
  sinceMs: number;
  /** Its answer is all there is from `sinceMs` on, and takes the place of what was kept. */
  whole: boolean;
  /** Everybody in it came back by themselves, so it may wait for company (`shared/together.ts`). */
  patient: AbortSignal | null;
  /** Null: it hasn't left yet. */
  seq: number | null;
  waiters: number;
  readonly controller: AbortController;
  promise: Promise<Loaded<T>>;
}

interface Kept<T> {
  readonly row: T;
  /** The newest request that told of it. */
  readonly seq: number;
}

/** All that is known about one account. Another one, or a reset, starts a new one of these: nothing is ever carried over. */
interface HistoryState<T> {
  readonly user: string;
  readonly ownerLower: string;
  readonly turn: number;
  /** What the page knew of both when this began. The answers name them too, and are compared with each other. */
  venueId: string | null;
  standing: string | null;
  over: boolean;
  coveredFrom: number | null;
  rows: Map<string, Kept<T>>;
  sortedAll: T[] | null;
  readonly slices: Map<number, T[]>;
  newestMs: number | null;
  /** From where, and when, whole lists were asked for. */
  readonly wholeAt: Map<number, number>;
  lastFetchedAt: number;
  lastEnvelope: Omit<HistoryEnvelope<T>, 'value'> | null;
  readonly flights: Set<Flight<T>>;
}

const MAX_STORED_ACCOUNTS = 8;
/** One change can hit a request more than once: the account turns, and then its older past comes in. */
const ASKED_MOST = 4;
const ABORTED: ApiResult<never> = { ok: false, reason: 'aborted', message: '' };

type Name = string | null | undefined;
/** Two names that are both known, and aren't the same. */
const differs = (a: Name, b: Name): boolean => a != null && b != null && a !== b;

/** Its answer, or word that it was given up: at once then, because some readers go on although they were told to stop. */
function awaitShared<T>(flight: Flight<T>, signal: AbortSignal): Promise<Loaded<T>> {
  flight.waiters += 1;
  return new Promise((resolve) => {
    let left = false;
    const leave = (result: Loaded<T>) => {
      if (left) return;
      left = true;
      signal.removeEventListener('abort', onAbort);
      flight.controller.signal.removeEventListener('abort', givenUp);
      flight.waiters -= 1;
      resolve(result);
    };
    const givenUp = () => leave(ABORTED);
    const onAbort = () => {
      leave(ABORTED);
      if (flight.waiters === 0) flight.controller.abort();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    flight.controller.signal.addEventListener('abort', givenUp, { once: true });
    void flight.promise.then(leave);
  });
}

export function createIncrementalHistory<T, Source>({
  idOf,
  timeOf,
  overlapMs,
  fetch,
  sourceNow,
  mergeRow,
  userId,
  venueId,
  turn,
  standing,
  now = () => Date.now(),
}: IncrementalHistoryOptions<T, Source>): IncrementalHistory<T, Source> {
  const states = new Map<string, HistoryState<T>>();
  /** Who has asked before, also before the last reset. */
  const askedBefore = new Set<string>();
  let lastSeq = 0;

  const user = () => userId() ?? '';
  const safeTime = (row: T): number => {
    const at = timeOf(row);
    return Number.isFinite(at) ? at : 0;
  };

  function end(key: string, state: HistoryState<T>): void {
    state.over = true;
    states.delete(key);
    for (const flight of state.flights) flight.controller.abort();
  }

  function reset(owner?: string): void {
    const ownerLower = owner?.toLowerCase();
    if (ownerLower === undefined) askedBefore.clear();
    for (const [key, state] of states) if (ownerLower === undefined || state.ownerLower === ownerLower) end(key, state);
  }

  /** Whether it is still about the person who is signed in and the account that stands there. */
  const stands = (state: HistoryState<T>): boolean =>
    !state.over &&
    state.user === user() &&
    state.turn === turn(state.ownerLower) &&
    !differs(state.venueId, venueId()) &&
    !differs(state.standing, standing(state.ownerLower));

  function stateFor(owner: string): HistoryState<T> {
    const ownerLower = owner.toLowerCase();
    for (const [key, state] of states) if (state.user !== user() || (state.ownerLower === ownerLower && !stands(state))) end(key, state);
    const kept = states.get(ownerLower);
    states.delete(ownerLower);
    if (kept) {
      kept.venueId ??= venueId();
      kept.standing ??= standing(ownerLower);
      states.set(ownerLower, kept);
      return kept;
    }
    for (const [key, state] of states) {
      if (states.size < MAX_STORED_ACCOUNTS) break;
      if (state.flights.size === 0) end(key, state);
    }
    const created: HistoryState<T> = {
      user: user(),
      ownerLower,
      turn: turn(ownerLower),
      venueId: venueId(),
      standing: standing(ownerLower),
      over: false,
      coveredFrom: null,
      rows: new Map(),
      sortedAll: null,
      slices: new Map(),
      newestMs: null,
      wholeAt: new Map(),
      lastFetchedAt: 0,
      lastEnvelope: null,
      flights: new Set(),
    };
    states.set(ownerLower, created);
    return created;
  }

  function sliceOf(state: HistoryState<T>, floorMs: number): T[] {
    state.sortedAll ??= Array.from(state.rows.values(), ({ row }) => row).sort((a, b) => safeTime(a) - safeTime(b));
    const all = state.sortedAll;
    if (floorMs <= 0) return all;
    let slice = state.slices.get(floorMs);
    if (!slice) {
      slice = all.length === 0 || safeTime(all[0]!) >= floorMs ? all : all.filter((row) => safeTime(row) >= floorMs);
      state.slices.set(floorMs, slice);
    }
    return slice;
  }

  /** From where this reader has to ask now. */
  function wanted(state: HistoryState<T>, { floorMs, wholeEveryMs }: HistoryCaller): { readonly sinceMs: number; readonly whole: boolean } {
    let wholeAt = -Infinity;
    for (const [from, at] of state.wholeAt) if (from <= floorMs) wholeAt = Math.max(wholeAt, at);
    const age = now() - wholeAt;
    // a clock that was put back says nothing about how old it is
    if (state.newestMs === null || age < 0 || age >= wholeEveryMs) return { sinceMs: floorMs, whole: true };
    const from = Math.floor(Math.max(0, state.newestMs - overlapMs) / 1000) * 1000;
    return from > floorMs ? { sinceMs: from, whole: false } : { sinceMs: floorMs, whole: true };
  }

  const envelopeOf = ({ asOf, venueId, account }: HistoryEnvelope<T>): Omit<HistoryEnvelope<T>, 'value'> => ({
    asOf,
    ...(venueId !== undefined ? { venueId } : {}),
    ...(account !== undefined ? { account } : {}),
  });

  function merge(state: HistoryState<T>, { sinceMs, whole }: Flight<T>, seq: number, askedAt: number, data: HistoryEnvelope<T>): void {
    const told = new Map<string, Kept<T>>();
    let changed = false;
    for (const raw of data.value) {
      const id = idOf(raw);
      const prev = state.rows.get(id);
      if (prev && prev.seq > seq) {
        told.set(id, prev);
        continue;
      }
      const row = prev ? (share(prev.row, mergeRow ? mergeRow(prev.row, raw) : raw) as T) : raw;
      changed ||= row !== prev?.row;
      told.set(id, { row, seq });
    }
    if (whole) {
      // in the order the exchange gives them, and without what it no longer tells of
      for (const [id, prev] of state.rows) if (!told.has(id) && (prev.seq > seq || safeTime(prev.row) < sinceMs)) told.set(id, prev);
      state.rows = told;
      changed = true;
      state.coveredFrom = Math.min(state.coveredFrom ?? sinceMs, sinceMs);
      state.wholeAt.set(sinceMs, Math.max(state.wholeAt.get(sinceMs) ?? askedAt, askedAt));
    } else for (const [id, one] of told) state.rows.set(id, one);

    if (changed) {
      state.sortedAll = null;
      state.slices.clear();
      state.newestMs = null;
      for (const { row } of state.rows.values()) {
        const at = timeOf(row);
        if (Number.isFinite(at)) state.newestMs = Math.max(state.newestMs ?? at, at);
      }
    }
    state.lastFetchedAt = now();
    state.lastEnvelope = envelopeOf(data);
  }

  async function run(source: Source, owner: string, state: HistoryState<T>, flight: Flight<T>): Promise<Loaded<T>> {
    const { signal } = flight.controller;
    try {
      // everybody who asks in the same moment is in it before it leaves
      await Promise.resolve();
      if (signal.aborted || !stands(state)) return ABORTED;
      const seq = (lastSeq += 1);
      flight.seq = seq;
      if (flight.patient) waitsLike(signal, flight.patient);
      const askedAt = now();
      const answer = await fetch(source, owner, new Date(flight.sinceMs).toISOString(), signal);
      // some readers answer although they were told to stop
      if (signal.aborted || !stands(state)) return ABORTED;
      if (!answer.ok) return answer;
      const last = state.lastEnvelope;
      if (last && (differs(last.venueId, answer.data.venueId) || differs(last.account, answer.data.account))) {
        end(state.ownerLower, state);
        return ABORTED;
      }
      merge(state, flight, seq, askedAt, answer.data);
      return answer;
    } catch (error) {
      return signal.aborted ? ABORTED : { ok: false, reason: 'unreachable', message: error instanceof Error ? error.message : '' };
    } finally {
      state.flights.delete(flight);
    }
  }

  /**
   * A request that this reader can share. One that hasn't left yet always. One that is on its way was asked before now, so it is no answer for somebody
   * who asks again at once, because an order was just sent. It is one for a reader that asks for the first time, and for one that came back by itself.
   */
  function joinable(state: HistoryState<T>, want: ReturnType<typeof wanted>, patient: boolean, first: boolean): Flight<T> | null {
    for (const flight of state.flights) {
      if (flight.controller.signal.aborted) continue;
      if (flight.seq === null) return flight;
      if (flight.sinceMs > want.sinceMs || (want.whole && !flight.whole)) continue;
      if (patient || (first && flight.patient === null)) return flight;
    }
    return null;
  }

  async function load(source: Source, owner: string, caller: HistoryCaller, signal: AbortSignal): Promise<Loaded<T>> {
    for (let asked = 0; asked < ASKED_MOST; asked += 1) {
      if (signal.aborted) return ABORTED;
      const state = stateFor(owner);
      const reader = `${state.user}:${state.ownerLower}:${caller.id}`;
      // after a reset everything that is kept or on its way was asked for later than this began
      const first = asked > 0 || !askedBefore.has(reader);
      askedBefore.add(reader);

      const age = now() - state.lastFetchedAt;
      const covered = state.coveredFrom !== null && state.coveredFrom <= caller.floorMs;
      if (first && covered && state.lastEnvelope && age >= 0 && age < caller.reuseWindowMs)
        return { ok: true, data: { ...state.lastEnvelope, value: sliceOf(state, caller.floorMs) } };

      const want = wanted(state, caller);
      const patient = waits(signal);
      let flight = joinable(state, want, patient, first);
      if (!flight) {
        const made: Flight<T> = {
          ...want,
          patient: patient ? signal : null,
          seq: null,
          waiters: 0,
          controller: new AbortController(),
          promise: Promise.resolve(ABORTED),
        };
        state.flights.add(made);
        made.promise = run(asked === 0 ? source : sourceNow(), owner, state, made);
        flight = made;
      } else if (flight.seq === null) {
        flight.sinceMs = Math.min(flight.sinceMs, want.sinceMs);
        flight.whole ||= want.whole;
        if (!patient) flight.patient = null;
      }

      const answer = await awaitShared(flight, signal);
      if (signal.aborted) return ABORTED;
      if (!stands(state)) continue;
      return answer.ok ? { ok: true, data: { ...envelopeOf(answer.data), value: sliceOf(state, caller.floorMs) } } : answer;
    }
    return { ok: false, reason: 'unreachable', message: '' };
  }

  return { load, reset };
}
