import { AddressReader } from '@intafaced/address-reader';
import type {
  ReplayAddressResult,
  ReplayFrom,
  ReplayLookupRequest,
  ReplayLookupState,
  ReplayRunRequest,
  ReplayRunResult,
  ReplayScenarioPublic,
  ReplayScenarioSummary,
  ReplayTradeScope,
} from '@intafaced/venue-contracts';
import type { RealHistory } from '../engine.js';
import type { ListedCoin } from '../market.js';
import {
  buildScenarioFromAddress,
  resolveTradeScope,
  shortAddress,
  type BuiltAddressScenario,
  type ReplayAddressReads,
} from './from-address.js';
import { buildScenarioFromPractice, checkPracticeEligibility, type PracticeReplaySnapshot } from './from-practice.js';
import { buildPublicScenario, runTwinFutures } from './run.js';
import { buildRecordedScenarios } from './scenarios.js';
import type { ReplayScenarioInternal } from './types.js';

export interface ReplayManagerDeps {
  readonly now: () => number;
  readonly listedCoins: () => readonly ListedCoin[];
  readonly reads: ReplayAddressReads | null;
  readonly history: RealHistory;
  readonly bookOf: (id: string) => string | null;
  /** What is looked up under this name nobody waits for. */
  readonly nobody?: string;
}

interface KeptScenario {
  readonly scope: string;
  readonly createdAt: number;
  readonly scenario: ReplayScenarioInternal;
  readonly publicView: ReplayScenarioPublic;
}

interface CachedTemplate {
  readonly cachedAt: number;
  /** Stored with the canonical resolved public address (never exposed to borrowed callers). */
  readonly resolvedAddress: string;
  readonly primaryCoin: string;
  readonly scenario: ReplayScenarioInternal;
}

interface ScopeWaiter {
  readonly id: string;
  readonly scope: string;
  readonly jobKey: string;
  readonly shown: boolean;
  settled: boolean;
  readonly finish: (result: ReplayAddressResult, state?: 'done' | 'failed' | 'cancelled') => void;
}

interface ScopeLookup {
  readonly id: string;
  readonly jobKey: string;
  readonly shown: boolean;
  readonly createdAt: number;
  state: ReplayLookupState['state'];
  phase: string;
  outcome: ReplayAddressResult | null;
  waiter: ScopeWaiter | null;
}

interface SharedLookup {
  readonly key: string;
  readonly kind: 'address' | 'practice' | 'address_trade';
  readonly targetAddress: string | null;
  readonly practiceSnapshot: PracticeReplaySnapshot | null;
  readonly trade?: ReplayTradeScope;
  state: 'waiting' | 'running' | 'done';
  phase: string;
  readonly abort: AbortController;
  readonly waiters: Set<ScopeWaiter>;
  /** Nobody waits for it, so everybody who waits for the exchange goes first. */
  readonly isAhead?: boolean;
}

const KEPT_MS = 15 * 60_000;
const KEPT_MAX = 200;
/** Shared in-memory cache of completed public-address windows so the same ten minutes are never read twice. After this long, one is looked up again. */
const CACHE_TTL_MS = 15 * 60_000;
/** Until then whoever asks still gets the one found before at once: it names its own time, and a new search can take a minute on a busy exchange. */
const CACHE_SHOWN_MS = 2 * 60 * 60_000;
const CACHE_MAX = 100;
/** At most two public replay lookups run across the whole exchange at once; additional callers wait in a small bounded line. */
const MAX_CONCURRENT = 2;
const MAX_QUEUE = 12;

const CANCELLED_REPLY: ReplayAddressResult = { ok: false, failure: 'no_answer', words: 'Lookup was cancelled.' };
const QUEUE_FULL_REPLY: ReplayAddressResult = {
  ok: false,
  failure: 'too_many_waiting',
  words: 'Several public lookups are already running. Wait a moment and try again.',
};

/**
 * Manages built-in recorded scenarios and caller-scoped in-memory scenarios derived from public Hyperliquid addresses.
 * - Built-in scenarios are public and read-only.
 * - Address-derived lookups run behind live traffic on their own budget, at most one at a time per person and two in total,
 *   cancel cleanly when replaced or disconnected, coalesce duplicate in-flight requests, expose non-blocking progress in plain words,
 *   and cache completed windows so the same ten minutes are never read twice.
 * - Every returned scenario ID is isolated strictly by `scope` (never shared across callers, never written to SQLite, never logged).
 */
export class ReplayManager {
  private readonly builtIn = new Map<string, { readonly scenario: ReplayScenarioInternal; readonly publicView: ReplayScenarioPublic }>();
  private readonly scoped = new Map<string, KeptScenario>();
  private readonly cache = new Map<string, CachedTemplate>();
  private readonly inFlight = new Map<string, SharedLookup>();
  private readonly activeByScope = new Map<string, ScopeWaiter>();
  private readonly lookupsByScope = new Map<string, ScopeLookup>();
  private readonly queue: SharedLookup[] = [];
  private runningCount = 0;
  private seq = 0;

  constructor(private readonly deps: ReplayManagerDeps) {
    for (const scenario of buildRecordedScenarios()) {
      this.builtIn.set(scenario.id, { scenario, publicView: buildPublicScenario(scenario) });
    }
  }

  list(): readonly ReplayScenarioSummary[] {
    return [...this.builtIn.values()].map(({ publicView: s }) => ({
      id: s.id,
      title: s.title,
      subtitle: s.subtitle,
      source: s.source,
      startMs: s.startMs,
      endMs: s.endMs,
      markets: s.markets.map((m) => m.symbol),
      startEquity: s.startEquity,
    }));
  }

  get(scope: string, scenarioId: string): ReplayScenarioPublic | null {
    const fixed = this.builtIn.get(scenarioId);
    if (fixed) return fixed.publicView;
    return this.resolveScoped(scope, scenarioId)?.publicView ?? null;
  }

  /** Cancels any queued or running public lookup belonging to `scope`. Returns true when an active lookup was stopped. */
  cancel(scope: string): boolean {
    const waiter = this.activeByScope.get(scope);
    if (!waiter) return false;
    this.dropWaiter(waiter, CANCELLED_REPLY, 'cancelled');
    return true;
  }

  /** Current scheduler counts for diagnostics and tests (never includes addresses or scopes). */
  stats(): { readonly running: number; readonly waiting: number; readonly cached: number } {
    this.pruneCache();
    return { running: this.runningCount, waiting: this.queue.length, cached: this.cache.size };
  }

  /**
   * Non-blocking start, poll, or cancel for a public lookup. Returns immediately (<5ms) so HTTP timeouts never cut off
   * large accounts, while reporting live progress words and queue position.
   */
  lookup(scope: string, req: ReplayLookupRequest): ReplayLookupState | null {
    this.pruneLookups();
    if (req.kind === 'cancel') {
      this.cancel(scope);
      const record = this.lookupsByScope.get(scope);
      if (!record) return null;
      if (record.state === 'waiting' || record.state === 'reading') {
        record.state = 'cancelled';
        record.phase = 'Cancelled';
        record.outcome = CANCELLED_REPLY;
        record.waiter = null;
      }
      return this.viewOfLookup(record);
    }
    if (req.kind === 'poll') {
      const record = this.lookupsByScope.get(scope);
      return record ? this.viewOfLookup(record) : null;
    }

    const from = req.from;
    const id = `look-${this.deps.now()}-${++this.seq}`;
    const failNow = (outcome: ReplayAddressResult): ReplayLookupState => {
      this.cancel(scope);
      const record: ScopeLookup = {
        id,
        jobKey: '',
        shown: true,
        createdAt: this.deps.now(),
        state: 'failed',
        phase: '',
        outcome,
        waiter: null,
      };
      this.keepLookup(scope, record);
      return this.viewOfLookup(record);
    };

    if (!this.deps.reads) {
      return failNow({ ok: false, failure: 'no_answer', words: 'Reading public Hyperliquid addresses is not available on this exchange.' });
    }
    const isBook = 'book' in from;
    const rawAddress = isBook ? this.deps.bookOf(from.book) : AddressReader.address(from.address);
    if (rawAddress === null) {
      return failNow({
        ok: false,
        failure: 'not_an_address',
        words: isBook
          ? 'That active trader is no longer available. Pick another or paste a public 0x address.'
          : 'Use a public 0x address (42 characters starting with 0x). Never paste a private key or recovery words.',
      });
    }

    const shown = !isBook;
    const targetAddress = rawAddress.toLowerCase();

    // Serve cache hit immediately with zero upstream reads.
    this.pruneCache();
    const cached = this.cache.get(targetAddress);
    if (cached) {
      this.cancel(scope);
      this.cache.delete(targetAddress);
      this.cache.set(targetAddress, cached);
      if (this.deps.now() - cached.cachedAt > CACHE_TTL_MS) this.renew(targetAddress);
      const scenario = this.keepForScope(scope, cached, shown);
      const record: ScopeLookup = {
        id,
        jobKey: targetAddress,
        shown,
        createdAt: this.deps.now(),
        state: 'done',
        phase: 'Ready',
        outcome: { ok: true, scenario },
        waiter: null,
      };
      this.keepLookup(scope, record);
      return this.viewOfLookup(record);
    }

    // If this scope is already waiting/reading the exact same target, return the live lookup cleanly without restarting it.
    const existingLookup = this.lookupsByScope.get(scope);
    if (
      existingLookup &&
      (existingLookup.state === 'waiting' || existingLookup.state === 'reading') &&
      existingLookup.jobKey === targetAddress &&
      existingLookup.shown === shown &&
      existingLookup.waiter &&
      !existingLookup.waiter.settled
    ) {
      return this.viewOfLookup(existingLookup);
    }

    const existing = this.activeByScope.get(scope);
    if (existing && existing.jobKey !== targetAddress) {
      this.dropWaiter(existing, CANCELLED_REPLY, 'cancelled');
    }

    let job = this.lookedUp(targetAddress, scope);
    if (!job) {
      if (this.runningCount >= MAX_CONCURRENT && this.queue.length >= MAX_QUEUE) {
        return failNow(QUEUE_FULL_REPLY);
      }
      job = {
        key: targetAddress,
        kind: 'address',
        targetAddress,
        practiceSnapshot: null,
        state: 'waiting',
        phase: 'Waiting in line…',
        abort: new AbortController(),
        waiters: new Set(),
        isAhead: scope === this.deps.nobody,
      };
      this.inFlight.set(targetAddress, job);
      this.queue.push(job);
    }

    const record: ScopeLookup = {
      id,
      jobKey: targetAddress,
      shown,
      createdAt: this.deps.now(),
      state: job.state === 'running' ? 'reading' : 'waiting',
      phase: job.phase,
      outcome: null,
      waiter: null,
    };

    const waiter: ScopeWaiter = {
      id,
      scope,
      jobKey: targetAddress,
      shown,
      settled: false,
      finish: (outcome, forcedState) => {
        if (waiter.settled) return;
        waiter.settled = true;
        if (this.activeByScope.get(scope) === waiter) this.activeByScope.delete(scope);
        record.outcome = outcome;
        record.waiter = null;
        record.state = forcedState ?? (outcome.ok ? 'done' : 'failed');
        record.phase = outcome.ok ? 'Ready' : record.state === 'cancelled' ? 'Cancelled' : '';
      },
    };
    record.waiter = waiter;
    job.waiters.add(waiter);
    if (existing && existing.jobKey === targetAddress) {
      this.dropWaiter(existing, CANCELLED_REPLY, 'cancelled');
    }
    this.activeByScope.set(scope, waiter);
    this.keepLookup(scope, record);
    this.drain();
    return this.viewOfLookup(record);
  }

  /**
   * Non-blocking start for a caller's own play-money practice account (whole account or one closed trade).
   * Never shares results in the public address cache; scenarios remain strictly isolated to `scope`.
   */
  lookupPractice(scope: string, snapshot: PracticeReplaySnapshot, trade?: ReplayTradeScope): ReplayLookupState {
    this.pruneLookups();
    const id = `own-${this.deps.now()}-${++this.seq}`;
    const failNow = (outcome: ReplayAddressResult): ReplayLookupState => {
      this.cancel(scope);
      const record: ScopeLookup = {
        id,
        jobKey: '',
        shown: false,
        createdAt: this.deps.now(),
        state: 'failed',
        phase: '',
        outcome,
        waiter: null,
      };
      this.keepLookup(scope, record);
      return this.viewOfLookup(record);
    };

    const eligible = checkPracticeEligibility(snapshot, this.deps.now(), trade);
    if (!eligible.ok) {
      return failNow({ ok: false, failure: eligible.outcome.failure, words: eligible.outcome.words });
    }

    this.cancel(scope);
    if (this.runningCount >= MAX_CONCURRENT && this.queue.length >= MAX_QUEUE) {
      return failNow(QUEUE_FULL_REPLY);
    }

    const jobKey = `practice:${id}`;
    const job: SharedLookup = {
      key: jobKey,
      kind: 'practice',
      targetAddress: null,
      practiceSnapshot: snapshot,
      ...(trade ? { trade } : {}),
      state: 'waiting',
      phase: 'Waiting in line…',
      abort: new AbortController(),
      waiters: new Set(),
    };
    this.inFlight.set(jobKey, job);
    this.queue.push(job);

    const record: ScopeLookup = {
      id,
      jobKey,
      shown: false,
      createdAt: this.deps.now(),
      state: 'waiting',
      phase: job.phase,
      outcome: null,
      waiter: null,
    };
    const waiter: ScopeWaiter = {
      id,
      scope,
      jobKey,
      shown: false,
      settled: false,
      finish: (outcome, forcedState) => {
        if (waiter.settled) return;
        waiter.settled = true;
        if (this.activeByScope.get(scope) === waiter) this.activeByScope.delete(scope);
        record.outcome = outcome;
        record.waiter = null;
        record.state = forcedState ?? (outcome.ok ? 'done' : 'failed');
        record.phase = outcome.ok ? 'Ready' : record.state === 'cancelled' ? 'Cancelled' : '';
      },
    };
    record.waiter = waiter;
    job.waiters.add(waiter);
    this.activeByScope.set(scope, waiter);
    this.keepLookup(scope, record);
    this.drain();
    return this.viewOfLookup(record);
  }

  /**
   * Non-blocking single-trade lookup against a copied account's public Hyperliquid source address.
   * Never reads from or writes into the shared whole-account public cache; strictly isolated to `scope`.
   */
  lookupAddressTrade(scope: string, rawAddress: string, trade: ReplayTradeScope): ReplayLookupState {
    this.pruneLookups();
    const id = `trade-${this.deps.now()}-${++this.seq}`;
    const failNow = (outcome: ReplayAddressResult): ReplayLookupState => {
      this.cancel(scope);
      const record: ScopeLookup = {
        id,
        jobKey: '',
        shown: true,
        createdAt: this.deps.now(),
        state: 'failed',
        phase: '',
        outcome,
        waiter: null,
      };
      this.keepLookup(scope, record);
      return this.viewOfLookup(record);
    };

    if (!this.deps.reads) {
      return failNow({ ok: false, failure: 'no_answer', words: 'Reading public Hyperliquid addresses is not available on this exchange.' });
    }
    const clean = AddressReader.address(rawAddress);
    if (clean === null) {
      return failNow({ ok: false, failure: 'not_an_address', words: 'The copied public address is no longer valid.' });
    }
    const resolved = resolveTradeScope({
      trade,
      nowMs: this.deps.now(),
      listedSet: new Set(this.deps.listedCoins().map((c) => c.coin)),
    });
    if (!resolved.ok) {
      return failNow({ ok: false, failure: resolved.outcome.failure, words: resolved.outcome.words });
    }

    this.cancel(scope);
    if (this.runningCount >= MAX_CONCURRENT && this.queue.length >= MAX_QUEUE) {
      return failNow(QUEUE_FULL_REPLY);
    }

    const jobKey = `address_trade:${id}`;
    const job: SharedLookup = {
      key: jobKey,
      kind: 'address_trade',
      targetAddress: clean.toLowerCase(),
      practiceSnapshot: null,
      trade,
      state: 'waiting',
      phase: 'Waiting in line…',
      abort: new AbortController(),
      waiters: new Set(),
    };
    this.inFlight.set(jobKey, job);
    this.queue.push(job);

    const record: ScopeLookup = {
      id,
      jobKey,
      shown: true,
      createdAt: this.deps.now(),
      state: 'waiting',
      phase: job.phase,
      outcome: null,
      waiter: null,
    };
    const waiter: ScopeWaiter = {
      id,
      scope,
      jobKey,
      shown: true,
      settled: false,
      finish: (outcome, forcedState) => {
        if (waiter.settled) return;
        waiter.settled = true;
        if (this.activeByScope.get(scope) === waiter) this.activeByScope.delete(scope);
        record.outcome = outcome;
        record.waiter = null;
        record.state = forcedState ?? (outcome.ok ? 'done' : 'failed');
        record.phase = outcome.ok ? 'Ready' : record.state === 'cancelled' ? 'Cancelled' : '';
      },
    };
    record.waiter = waiter;
    job.waiters.add(waiter);
    this.activeByScope.set(scope, waiter);
    this.keepLookup(scope, record);
    this.drain();
    return this.viewOfLookup(record);
  }

  async fromAddress(scope: string, from: ReplayFrom, signal?: AbortSignal): Promise<ReplayAddressResult> {
    if (!this.deps.reads) {
      return { ok: false, failure: 'no_answer', words: 'Reading public Hyperliquid addresses is not available on this exchange.' };
    }
    if (signal?.aborted) return CANCELLED_REPLY;

    const isBook = 'book' in from;
    const rawAddress = isBook ? this.deps.bookOf(from.book) : AddressReader.address(from.address);
    if (rawAddress === null) {
      return {
        ok: false,
        failure: 'not_an_address',
        words: isBook
          ? 'That active trader is no longer available. Pick another or paste a public 0x address.'
          : 'Use a public 0x address (42 characters starting with 0x). Never paste a private key or recovery words.',
      };
    }

    const shown = !isBook;
    const targetAddress = rawAddress.toLowerCase();

    // Serve from in-memory cache immediately with zero upstream reads, minting a fresh caller-scoped scenario ID.
    this.pruneCache();
    const cached = this.cache.get(targetAddress);
    if (cached) {
      this.cancel(scope);
      this.cache.delete(targetAddress);
      this.cache.set(targetAddress, cached);
      if (this.deps.now() - cached.cachedAt > CACHE_TTL_MS) this.renew(targetAddress);
      return { ok: true, scenario: this.keepForScope(scope, cached, shown) };
    }

    const existing = this.activeByScope.get(scope);
    if (existing && existing.jobKey !== targetAddress) {
      this.dropWaiter(existing, CANCELLED_REPLY, 'cancelled');
    }

    let job = this.lookedUp(targetAddress, scope);
    if (!job) {
      if (this.runningCount >= MAX_CONCURRENT && this.queue.length >= MAX_QUEUE) {
        return QUEUE_FULL_REPLY;
      }
      job = {
        key: targetAddress,
        kind: 'address',
        targetAddress,
        practiceSnapshot: null,
        state: 'waiting',
        phase: 'Waiting in line…',
        abort: new AbortController(),
        waiters: new Set(),
        isAhead: scope === this.deps.nobody,
      };
      this.inFlight.set(targetAddress, job);
      this.queue.push(job);
    }

    return await new Promise<ReplayAddressResult>((resolve) => {
      let detachSignal: (() => void) | undefined;
      const waiter: ScopeWaiter = {
        id: `sync-${this.deps.now()}-${++this.seq}`,
        scope,
        jobKey: targetAddress,
        shown,
        settled: false,
        finish: (result) => {
          if (waiter.settled) return;
          waiter.settled = true;
          detachSignal?.();
          if (this.activeByScope.get(scope) === waiter) this.activeByScope.delete(scope);
          resolve(result);
        },
      };
      if (signal) {
        const onAbort = () => this.dropWaiter(waiter, CANCELLED_REPLY, 'cancelled');
        signal.addEventListener('abort', onAbort, { once: true });
        detachSignal = () => signal.removeEventListener('abort', onAbort);
      }
      job.waiters.add(waiter);
      if (existing && existing.jobKey === targetAddress) {
        this.dropWaiter(existing, CANCELLED_REPLY, 'cancelled');
      }
      this.activeByScope.set(scope, waiter);
      if (signal?.aborted) {
        this.dropWaiter(waiter, CANCELLED_REPLY, 'cancelled');
        return;
      }
      this.drain();
    });
  }

  async run(scope: string, request: ReplayRunRequest): Promise<ReplayRunResult | null> {
    const scenario = this.builtIn.get(request.scenarioId)?.scenario ?? this.resolveScoped(scope, request.scenarioId)?.scenario ?? null;
    if (!scenario) return null;
    return runTwinFutures(scenario, request.decisionB, request.decisionA ?? null);
  }

  private viewOfLookup(record: ScopeLookup): ReplayLookupState {
    if (record.state === 'waiting' || record.state === 'reading') {
      const job = this.inFlight.get(record.jobKey);
      if (job) {
        const ahead = job.state === 'waiting' ? Math.max(0, this.queue.indexOf(job)) : 0;
        const state = job.state === 'running' ? 'reading' : 'waiting';
        const phase = state === 'waiting' ? (ahead > 0 ? `Waiting in line (${ahead} ahead)…` : 'Waiting for a lookup slot…') : job.phase;
        return { id: record.id, state, ahead, phase, outcome: null };
      }
    }
    return {
      id: record.id,
      state: record.state,
      ahead: 0,
      phase: record.phase,
      outcome: record.outcome,
    };
  }

  private keepLookup(scope: string, record: ScopeLookup): void {
    this.lookupsByScope.delete(scope);
    this.lookupsByScope.set(scope, record);
    for (const oldest of this.lookupsByScope.keys()) {
      if (this.lookupsByScope.size <= KEPT_MAX) break;
      const entry = this.lookupsByScope.get(oldest);
      if (entry && (entry.state === 'waiting' || entry.state === 'reading')) continue;
      this.lookupsByScope.delete(oldest);
    }
  }

  private pruneLookups(): void {
    const cutoff = this.deps.now() - KEPT_MS;
    for (const [k, v] of this.lookupsByScope) {
      if (v.createdAt < cutoff && v.state !== 'waiting' && v.state !== 'reading') {
        this.lookupsByScope.delete(k);
      }
    }
  }

  private dropWaiter(waiter: ScopeWaiter, reply: ReplayAddressResult, state: 'failed' | 'cancelled' = 'cancelled'): void {
    const job = this.inFlight.get(waiter.jobKey);
    waiter.finish(reply, state);
    if (!job) return;
    job.waiters.delete(waiter);
    if (job.waiters.size > 0) return;
    const idx = this.queue.indexOf(job);
    if (idx !== -1) this.queue.splice(idx, 1);
    if (job.state === 'waiting') {
      job.state = 'done';
      this.inFlight.delete(job.key);
    } else if (job.state === 'running') {
      job.abort.abort();
    }
    this.drain();
  }

  private drain(): void {
    while (this.runningCount < MAX_CONCURRENT && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job || job.state !== 'waiting') continue;
      if (job.waiters.size === 0) {
        job.state = 'done';
        this.inFlight.delete(job.key);
        continue;
      }
      job.state = 'running';
      job.phase = job.kind === 'practice' ? 'Checking your play account history…' : 'Checking account and recent results…';
      this.runningCount += 1;
      void this.execute(job);
    }
  }

  /**
   * This address, if it is being looked up already. Somebody who comes for what was looked up ahead doesn't wait behind everybody with it: it is asked
   * again as theirs, and the prices that are there stay.
   */
  private lookedUp(targetAddress: string, scope: string): SharedLookup | undefined {
    const job = this.inFlight.get(targetAddress);
    if (!job?.isAhead || scope === this.deps.nobody) return job;
    const theirs: SharedLookup = {
      ...job,
      state: 'waiting',
      phase: 'Waiting in line…',
      abort: new AbortController(),
      waiters: new Set(job.waiters),
      isAhead: false,
    };
    job.waiters.clear();
    const at = this.queue.indexOf(job);
    if (at !== -1) this.queue.splice(at, 1);
    job.abort.abort();
    this.inFlight.set(targetAddress, theirs);
    this.queue.push(theirs);
    return theirs;
  }

  /** Nobody waits for this one, so it only starts while no other runs: a place always stays free for whoever does. */
  private renew(targetAddress: string): void {
    if (this.runningCount > 0 || this.inFlight.has(targetAddress)) return;
    const job: SharedLookup = {
      key: targetAddress,
      kind: 'address',
      targetAddress,
      practiceSnapshot: null,
      state: 'running',
      phase: 'Checking account and recent results…',
      abort: new AbortController(),
      waiters: new Set(),
      isAhead: true,
    };
    this.inFlight.set(targetAddress, job);
    this.runningCount += 1;
    void this.execute(job);
  }

  private async execute(job: SharedLookup): Promise<void> {
    const reads = this.deps.reads;
    let built: BuiltAddressScenario;
    try {
      if (job.kind === 'practice' && job.practiceSnapshot) {
        built = await buildScenarioFromPractice({
          id: `own-${this.deps.now()}-${++this.seq}`,
          nowMs: this.deps.now(),
          snapshot: job.practiceSnapshot,
          listedCoins: this.deps.listedCoins(),
          history: this.deps.history,
          ...(job.trade ? { trade: job.trade } : {}),
          signal: job.abort.signal,
          onProgress: (phase) => {
            job.phase = phase;
          },
        });
      } else if (!reads || job.targetAddress === null) {
        built = { ok: false, failure: 'no_answer', words: 'Reading public Hyperliquid addresses is not available on this exchange.' };
      } else {
        built = await buildScenarioFromAddress({
          rawAddress: job.targetAddress,
          shown: true,
          id: `tpl-${this.deps.now()}-${++this.seq}`,
          turn: job.isAhead ? 'ahead' : 'replay',
          nowMs: this.deps.now(),
          listedCoins: this.deps.listedCoins(),
          reads,
          history: this.deps.history,
          ...(job.trade ? { trade: job.trade } : {}),
          signal: job.abort.signal,
          onProgress: (phase) => {
            job.phase = phase;
          },
        });
      }
    } catch {
      built = job.abort.signal.aborted
        ? { ok: false, failure: 'no_answer', words: 'Lookup was cancelled.', cancelled: true }
        : { ok: false, failure: 'no_answer', words: 'Hyperliquid did not answer in time. Try again in a moment.' };
    } finally {
      job.state = 'done';
      this.runningCount = Math.max(0, this.runningCount - 1);
      if (this.inFlight.get(job.key) === job) this.inFlight.delete(job.key);
    }

    const waiters = [...job.waiters];
    job.waiters.clear();

    if (built.ok) {
      if (job.kind === 'practice' || job.kind === 'address_trade') {
        this.drain();
        for (const waiter of waiters) {
          if (waiter.settled) continue;
          waiter.finish({ ok: true, scenario: this.keepPracticeForScope(waiter.scope, built.scenario) }, 'done');
        }
        return;
      }
      const resolvedAddress = (built.scenario.address ?? job.targetAddress ?? '').toLowerCase();
      const primaryCoin = built.scenario.primaryMarket.replace(/-PERP$/i, '');
      const template: CachedTemplate = {
        cachedAt: this.deps.now(),
        resolvedAddress,
        primaryCoin,
        scenario: built.scenario,
      };
      if (job.targetAddress) this.storeCache(job.targetAddress, template);
      if (resolvedAddress && resolvedAddress !== job.targetAddress) this.storeCache(resolvedAddress, template);
      this.drain();
      for (const waiter of waiters) {
        if (waiter.settled) continue;
        waiter.finish({ ok: true, scenario: this.keepForScope(waiter.scope, template, waiter.shown) }, 'done');
      }
      return;
    }

    this.drain();
    const failureReply: ReplayAddressResult = { ok: false, failure: built.failure, words: built.words };
    const endState = built.cancelled ? 'cancelled' : 'failed';
    for (const waiter of waiters) {
      if (!waiter.settled) waiter.finish(failureReply, endState);
    }
  }

  private keepPracticeForScope(scope: string, raw: ReplayScenarioInternal): ReplayScenarioPublic {
    this.prune();
    const id = `own-${this.deps.now()}-${++this.seq}`;
    const scenario: ReplayScenarioInternal = { ...raw, id };
    const publicView = buildPublicScenario(scenario);
    this.scoped.set(this.keyOf(scope, id), { scope, createdAt: this.deps.now(), scenario, publicView });
    this.trim();
    return publicView;
  }

  private keepForScope(scope: string, template: CachedTemplate, shown: boolean): ReplayScenarioPublic {
    this.prune();
    const id = `addr-${this.deps.now()}-${++this.seq}`;
    const who = shown ? shortAddress(template.resolvedAddress) : 'Public trader';
    const scenario: ReplayScenarioInternal = {
      ...template.scenario,
      id,
      title: `${who} · ${template.primaryCoin} ten minutes`,
      source: shown ? 'address' : 'borrowed',
      address: shown ? template.resolvedAddress : null,
    };
    const publicView = buildPublicScenario(scenario);
    this.scoped.set(this.keyOf(scope, id), { scope, createdAt: this.deps.now(), scenario, publicView });
    this.trim();
    return publicView;
  }

  private storeCache(key: string, entry: CachedTemplate): void {
    this.pruneCache();
    this.cache.delete(key);
    this.cache.set(key, entry);
    for (const oldest of this.cache.keys()) {
      if (this.cache.size <= CACHE_MAX) break;
      this.cache.delete(oldest);
    }
  }

  private pruneCache(): void {
    const cutoff = this.deps.now() - CACHE_SHOWN_MS;
    for (const [k, v] of this.cache) {
      if (v.cachedAt < cutoff) this.cache.delete(k);
    }
  }

  private keyOf(scope: string, scenarioId: string): string {
    return `${scope}\u0000${scenarioId}`;
  }

  private resolveScoped(scope: string, scenarioId: string): KeptScenario | null {
    this.prune();
    const found = this.scoped.get(this.keyOf(scope, scenarioId));
    if (!found || found.scope !== scope) return null;
    return found;
  }

  private prune(): void {
    const cutoff = this.deps.now() - KEPT_MS;
    for (const [k, v] of this.scoped) {
      if (v.createdAt < cutoff) this.scoped.delete(k);
    }
  }

  private trim(): void {
    for (const k of this.scoped.keys()) {
      if (this.scoped.size <= KEPT_MAX) break;
      this.scoped.delete(k);
    }
  }
}
