// @vitest-environment node
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';

const brSize = (json: string): number =>
  brotliCompressSync(Buffer.from(json, 'utf8'), { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }).length;
import { describe, expect, it, vi } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import type { ApiResult } from '../../shared/api';
import { inCompany, waits } from '../../shared/together';
import { orNone } from './account';
import { createIncrementalHistory, type HistoryEnvelope } from './incremental-history';

const DAY_MS = 86_400_000;
const BASE_NOW = Date.parse('2026-12-25T12:00:00.000Z');
const WEEK_AGO = BASE_NOW - 7 * DAY_MS;
const WHOLE_MS = 9 * 60_000;
const WEEK_WHOLE_MS = 11 * 60_000;
const OWNER_A = '0x00000000000000000000000000000000000000aa';
const OWNER_B = '0x00000000000000000000000000000000000000bb';

const fill = (id: string, atMs: number, over: Partial<VenueFill> = {}): VenueFill => ({
  fillId: id,
  venueClientOrderId: `cloid-${id}`,
  symbol: 'BTC-PERP',
  side: 'buy',
  price: '95000.5',
  amount: '0.1',
  role: 'taker',
  venueFee: '4.275',
  builderFee: '0.95',
  feeAsset: 'USDC',
  realisedPnl: '12.5',
  filledAt: new Date(atMs).toISOString(),
  positionBefore: '0',
  ...over,
});

const fundingPayment = (id: string, atMs: number, over: Partial<VenueFundingPayment> = {}): VenueFundingPayment => ({
  paymentId: id,
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.5',
  markPrice: '95000',
  rate: '0.0001',
  amount: '-4.75',
  asset: 'USDC',
  periodAt: new Date(atMs).toISOString(),
  ...over,
});

interface RecordedCall {
  readonly owner: string;
  readonly sinceIso: string;
  readonly sinceMs: number;
  /** It may wait for company (`shared/together.ts`). */
  readonly waits: boolean;
  readonly rows: readonly unknown[];
}

function makeHarness<T>(opts: {
  readonly idOf: (row: T) => string;
  readonly timeOf: (row: T) => number;
  readonly overlapMs?: number;
  readonly mergeRow?: (prev: T, next: T) => T;
  readonly initialRows?: T[];
  readonly venueId?: string | null;
  readonly standing?: string | null;
}) {
  let rows = [...(opts.initialRows ?? [])];
  let currentUser: string | null = 'ann';
  let currentVenueId: string | null = opts.venueId === undefined ? 'hyperliquid' : opts.venueId;
  let currentTurn = 0;
  let currentStanding: string | null = opts.standing === undefined ? 'acct-1' : opts.standing;
  let currentNow = BASE_NOW;
  let asOfTick = 0;
  let nextError: ApiResult<HistoryEnvelope<T>> | null = null;
  let deferred: {
    promise: Promise<void>;
    resolve: () => void;
    deaf: boolean;
    signal?: AbortSignal;
  } | null = null;
  const calls: RecordedCall[] = [];

  const fetch = async (_source: object, owner: string, sinceIso: string, signal: AbortSignal): Promise<ApiResult<HistoryEnvelope<T>>> => {
    const sinceMs = Date.parse(sinceIso);
    // what the exchange knows when it is asked, however long its answer takes
    const known = rows;
    if (deferred) {
      const held = deferred;
      held.signal = signal;
      await held.promise;
      if (signal.aborted && !held.deaf) return { ok: false, reason: 'aborted', message: '' };
    }
    if (nextError) {
      const err = nextError;
      calls.push({ owner, sinceIso, sinceMs, waits: waits(signal), rows: [] });
      return err;
    }
    const filtered = known.filter((row) => opts.timeOf(row) >= sinceMs).sort((a, b) => opts.timeOf(a) - opts.timeOf(b));
    asOfTick += 1;
    const envelope: HistoryEnvelope<T> = {
      value: filtered,
      asOf: new Date(currentNow + asOfTick * 100).toISOString(),
      ...(currentVenueId ? { venueId: currentVenueId } : {}),
      ...(currentStanding ? { account: currentStanding } : {}),
    };
    calls.push({ owner, sinceIso, sinceMs, waits: waits(signal), rows: filtered });
    return { ok: true, data: envelope };
  };

  const source = {};
  const history = createIncrementalHistory<T, object>({
    sourceNow: () => source,
    idOf: opts.idOf,
    timeOf: opts.timeOf,
    overlapMs: opts.overlapMs ?? 60_000,
    fetch,
    mergeRow: opts.mergeRow,
    userId: () => currentUser,
    venueId: () => currentVenueId,
    turn: () => currentTurn,
    standing: () => currentStanding,
    now: () => currentNow,
  });

  const ALL = { id: 'all' as const, floorMs: 0, reuseWindowMs: 2_000, wholeEveryMs: WHOLE_MS };
  const RECENT = { id: 'recent' as const, floorMs: WEEK_AGO, reuseWindowMs: 2_000, wholeEveryMs: WEEK_WHOLE_MS };

  return {
    history,
    calls,
    ALL,
    RECENT,
    loadAll: (owner = OWNER_A, signal = new AbortController().signal, reuseWindowMs = 2_000) =>
      history.load(source, owner, { ...ALL, reuseWindowMs }, signal),
    loadRecent: (owner = OWNER_A, signal = new AbortController().signal, reuseWindowMs = 2_000) =>
      history.load(source, owner, { ...RECENT, reuseWindowMs }, signal),
    setRows: (next: T[]) => void (rows = [...next]),
    addRows: (...more: T[]) => void (rows = [...rows, ...more]),
    setUser: (u: string | null) => void (currentUser = u),
    setVenueId: (v: string | null) => void (currentVenueId = v),
    setStanding: (s: string | null) => void (currentStanding = s),
    bumpTurn: () => void (currentTurn += 1),
    advanceNow: (ms: number) => void (currentNow += ms),
    setNow: (ms: number) => void (currentNow = ms),
    setError: (err: ApiResult<HistoryEnvelope<T>> | null) => void (nextError = err),
    /** Every request from now on hangs until `release`. `letOthersPass`: only those that have left already. `deaf`: it answers although it was given up. */
    holdNext: ({ deaf = false } = {}) => {
      let resolve: () => void = () => undefined;
      const promise = new Promise<void>((r) => (resolve = r));
      const held: NonNullable<typeof deferred> = { promise, resolve, deaf };
      deferred = held;
      return {
        letOthersPass: () => void (deferred = null),
        release: () => {
          deferred = null;
          held.resolve();
        },
        signal: () => held.signal,
      };
    },
  };
}

describe('createIncrementalHistory', () => {
  // Catches: duplicate full-history downloads on Cold Open Home when `allFills` and `readFills` mount together or sequentially.
  it('dedupes simultaneous and sequential all + recent reads on cold open into a single network call', async () => {
    const oldFill = fill('old-1', BASE_NOW - 30 * DAY_MS);
    const recentFill = fill('new-1', BASE_NOW - 5 * 60_000);
    const h = makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      initialRows: [oldFill, recentFill],
    });

    // Reverse mount order: `recent` starts first synchronously, `all` joins in the same tick -> widens to BEGINNING.
    const [recentRes, allRes] = await Promise.all([h.loadRecent(), h.loadAll()]);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.sinceMs).toBe(0);
    expect(allRes.ok && allRes.data.value.map((f) => f.fillId)).toEqual(['old-1', 'new-1']);
    expect(recentRes.ok && recentRes.data.value.map((f) => f.fillId)).toEqual(['new-1']);

    // Sequential mount (`money/lists.ts:listed` pattern: `all` finishes, then `recent` mounts 10ms later).
    const h2 = makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      initialRows: [oldFill, recentFill],
    });
    const firstAll = await h2.loadAll();
    h2.advanceNow(10);
    const firstRecent = await h2.loadRecent();
    expect(h2.calls).toHaveLength(1);
    expect(firstAll.ok && firstAll.data.value.map((f) => f.fillId)).toEqual(['old-1', 'new-1']);
    expect(firstRecent.ok && firstRecent.data.value.map((f) => f.fillId)).toEqual(['new-1']);
    expect(firstAll.ok && firstRecent.ok && firstRecent.data.asOf).toBe(firstAll.ok ? firstAll.data.asOf : '');
  });

  // Catches: `readFills` joining an already in-flight `allFills` HTTP request (50ms later) firing a second request.
  it('joins an already in-flight superset request without issuing a second network call', async () => {
    const h = makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      initialRows: [fill('old', BASE_NOW - 20 * DAY_MS), fill('new', BASE_NOW - 10_000)],
    });

    const gate = h.holdNext();
    const allPromise = h.loadAll();
    // Drain microtask so `all` actually dispatches HTTP and enters `flights`.
    await Promise.resolve();
    await Promise.resolve();
    expect(h.calls).toHaveLength(0); // still waiting on gate before recording

    const recentPromise = h.loadRecent();
    gate.release();

    const [allRes, recentRes] = await Promise.all([allPromise, recentPromise]);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.sinceMs).toBe(0);
    expect(allRes.ok && allRes.data.value.map((f) => f.fillId)).toEqual(['old', 'new']);
    expect(recentRes.ok && recentRes.data.value.map((f) => f.fillId)).toEqual(['new']);
  });

  // Catches: Desk-first -> Home -> Desk losing older fills or re-downloading full history on return to Desk.
  it('widens to BEGINNING when all starts after recent, then polls incrementally on Desk return', async () => {
    const h = makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      initialRows: [fill('old', BASE_NOW - 40 * DAY_MS), fill('new', BASE_NOW - 60_000)],
    });

    // 1. User opens Desk directly (`recent` only).
    const desk1 = await h.loadRecent();
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.sinceMs).toBe(WEEK_AGO);
    expect(desk1.ok && desk1.data.value.map((f) => f.fillId)).toEqual(['new']);

    // 2. User navigates to Home (`all` needs BEGINNING since coveredFrom = WEEK_AGO > 0).
    h.advanceNow(5_000);
    const home = await h.loadAll();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1]!.sinceMs).toBe(0);
    expect(home.ok && home.data.value.map((f) => f.fillId)).toEqual(['old', 'new']);

    // 3. User switches back to Desk -> incremental watermark poll, NOT a full 7d re-download.
    h.advanceNow(5_000);
    const desk2 = await h.loadRecent();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2]!.sinceMs).toBe(Math.floor((BASE_NOW - 60_000 - 60_000) / 1000) * 1000);
    expect(desk2.ok && desk2.data.value.map((f) => f.fillId)).toEqual(['new']);
  });

  // Catches: watermark drift breaking `/api/v1/together` 304 ETag caching, lost rows on empty delta, or dropped fill `origin`.
  it('polls incrementally with stable since ISO for 304s, merges new rows without duplicates, and preserves origins', async () => {
    const t1 = BASE_NOW - 30 * DAY_MS;
    const t2 = BASE_NOW - 5 * 60_000;
    const t3 = BASE_NOW - 10_000;
    const h = makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      overlapMs: 60_000,
      mergeRow: (prev, next) => (next.origin === undefined && prev.origin !== undefined ? { ...next, origin: prev.origin } : next),
      initialRows: [fill('f1', t1), fill('f2', t2)],
    });

    // Initial full load
    const r0 = await h.loadAll();
    expect(r0.ok && r0.data.value.map((f) => f.fillId)).toEqual(['f1', 'f2']);

    // Subsequent unchanged polls send byte-for-byte identical `since` and reuse array reference.
    h.advanceNow(2_000);
    const r1 = await h.loadRecent();
    h.advanceNow(2_000);
    const r2 = await h.loadRecent();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[1]!.sinceIso).toBe(new Date(Math.floor((t2 - 60_000) / 1000) * 1000).toISOString());
    expect(h.calls[2]!.sinceIso).toBe(h.calls[1]!.sinceIso);
    expect(r1.ok && r2.ok && r2.data.value).toBe(r1.ok ? r1.data.value : null);

    // Empty delta response (e.g. server returns []) must NEVER wipe accumulated rows.
    h.setRows([]);
    h.advanceNow(2_000);
    const rEmpty = await h.loadRecent();
    expect(rEmpty.ok && rEmpty.data.value.map((f) => f.fillId)).toEqual(['f2']);

    // New fill arrives without origin, then next poll enriches origin, then later poll omits origin -> preserved!
    h.setRows([fill('f1', t1), fill('f2', t2), fill('f3', t3)]);
    h.advanceNow(2_000);
    const rNew = await h.loadRecent();
    expect(rNew.ok && rNew.data.value.map((f) => f.fillId)).toEqual(['f2', 'f3']);
    expect(rNew.ok && rNew.data.value[1]!.origin).toBeUndefined();

    // Watermark advanced to t3 - 60s
    h.setRows([fill('f1', t1), fill('f2', t2), fill('f3', t3, { origin: 'stop' })]);
    h.advanceNow(2_000);
    const rEnriched = await h.loadRecent();
    expect(h.calls.at(-1)!.sinceIso).toBe(new Date(Math.floor((t3 - 60_000) / 1000) * 1000).toISOString());
    expect(rEnriched.ok && rEnriched.data.value[1]!.origin).toBe('stop');

    // Later poll omits `origin` (order fell off venue's newest-100 list) -> previously known origin is preserved!
    h.setRows([fill('f1', t1), fill('f2', t2), fill('f3', t3)]);
    h.advanceNow(2_000);
    const rKept = await h.loadRecent();
    expect(rKept.ok && rKept.data.value[1]!.origin).toBe('stop');

    // `all` comes back after 10 minutes, reads everything again, and still loses no origin.
    h.advanceNow(600_000);
    const rAllLater = await h.loadAll();
    expect(h.calls.at(-1)!.sinceMs).toBe(0);
    expect(rAllLater.ok && rAllLater.data.value[2]!.origin).toBe('stop');
    expect(rAllLater.ok && rAllLater.data.value.map((f) => f.fillId)).toEqual(['f1', 'f2', 'f3']);
  });

  // Catches: stale rows leaking across owner switch, user switch, venue switch, accountTurn, or copy backfill reset.
  it('resets completely on owner, user, venue, accountTurn, and explicit backfill reset (but not cold-open null->known)', async () => {
    const h = makeHarness({
      idOf: (r: VenueFundingPayment) => r.paymentId,
      timeOf: (r) => Date.parse(r.periodAt),
      initialRows: [fundingPayment('p1', BASE_NOW - 10_000)],
      venueId: null,
      standing: null,
    });

    // Cold open starts with venueId=null, standing=null; after initial load they latch without resetting cache!
    await h.loadAll();
    h.setVenueId('hyperliquid');
    h.setStanding('acct-1');
    h.advanceNow(50);
    const reused = await h.loadRecent(OWNER_A, new AbortController().signal, 15_000);
    expect(h.calls).toHaveLength(1);
    expect(reused.ok && reused.data.value.map((p) => p.paymentId)).toEqual(['p1']);

    // 1. Owner switch isolates cleanly
    h.setRows([fundingPayment('b1', BASE_NOW - 5_000)]);
    const otherOwner = await h.loadAll(OWNER_B);
    expect(otherOwner.ok && otherOwner.data.value.map((p) => p.paymentId)).toEqual(['b1']);

    // 2. User switch on same wallet isolates cleanly
    h.setUser('ben');
    h.setRows([fundingPayment('ben1', BASE_NOW - 5_000)]);
    const otherUser = await h.loadAll(OWNER_A);
    expect(otherUser.ok && otherUser.data.value.map((p) => p.paymentId)).toEqual(['ben1']);
    h.setUser('ann');

    // 3. accountTurn bump resets watermark to BEGINNING
    h.setRows([fundingPayment('acct2-p1', BASE_NOW - 20 * DAY_MS)]);
    h.bumpTurn();
    h.setStanding('acct-2');
    const afterTurn = await h.loadAll(OWNER_A);
    expect(h.calls.at(-1)!.sinceMs).toBe(0);
    expect(afterTurn.ok && afterTurn.data.value.map((p) => p.paymentId)).toEqual(['acct2-p1']);

    // 4. venueId change resets watermark to BEGINNING
    h.setVenueId('practice');
    h.setRows([fundingPayment('prac-1', BASE_NOW - 15 * DAY_MS)]);
    const afterVenue = await h.loadAll(OWNER_A);
    expect(h.calls.at(-1)!.sinceMs).toBe(0);
    expect(afterVenue.ok && afterVenue.data.value.map((p) => p.paymentId)).toEqual(['prac-1']);

    // 5. Explicit reset(owner) (simulating `copy.grew()` / `everyFundingKey` reload when older funding arrives!)
    h.setRows([fundingPayment('older-backfill', BASE_NOW - 60 * DAY_MS), fundingPayment('prac-1', BASE_NOW - 15 * DAY_MS)]);
    h.history.reset(OWNER_A);
    const afterBackfill = await h.loadAll(OWNER_A);
    expect(h.calls.at(-1)!.sinceMs).toBe(0);
    expect(afterBackfill.ok && afterBackfill.data.value.map((p) => p.paymentId)).toEqual(['older-backfill', 'prac-1']);
  });

  // Catches: failed initial read poisoning watermark, or `not_offered` being mis-cached across `orNone` vs raw callers.
  it('recovers cleanly from errors and preserves exact orNone vs raw error semantics', async () => {
    const h = makeHarness({
      idOf: (r: VenueFundingPayment) => r.paymentId,
      timeOf: (r) => Date.parse(r.periodAt),
      initialRows: [fundingPayment('p1', BASE_NOW - 10_000)],
    });

    // 1. Initial read fails with `not_offered`: `orNone` turns it into `[]` for `all`, raw caller still gets error!
    h.setError({ ok: false, reason: 'error', code: 'trade.venue.not_offered', message: 'not offered' });
    const [allNotOffered, recentNotOffered] = await Promise.all([orNone(h.loadAll()), h.loadRecent()]);
    expect(allNotOffered.ok && allNotOffered.data.value).toEqual([]);
    expect(recentNotOffered.ok).toBe(false);
    expect(!recentNotOffered.ok && recentNotOffered.code).toBe('trade.venue.not_offered');

    // 2. Transient 500 on initial read must NOT poison coveredFrom or watermark.
    h.setError({ ok: false, reason: 'unreachable', message: 'down' });
    const failedInit = await h.loadAll();
    expect(failedInit.ok).toBe(false);

    h.setError(null);
    const recovered = await h.loadAll();
    expect(h.calls.at(-1)!.sinceMs).toBe(0);
    expect(recovered.ok && recovered.data.value.map((p) => p.paymentId)).toEqual(['p1']);

    // 3. Error during incremental poll must NOT lose accumulated rows, and next poll resumes from watermark.
    h.setError({ ok: false, reason: 'unreachable', message: 'blip' });
    h.advanceNow(15_000);
    const failedDelta = await h.loadRecent();
    expect(failedDelta.ok).toBe(false);

    h.setError(null);
    h.addRows(fundingPayment('p2', BASE_NOW - 1_000));
    h.advanceNow(15_000);
    const afterBlip = await h.loadRecent();
    expect(h.calls.at(-1)!.sinceMs).toBe(Math.floor((BASE_NOW - 10_000 - 60_000) / 1000) * 1000);
    expect(afterBlip.ok && afterBlip.data.value.map((p) => p.paymentId)).toEqual(['p1', 'p2']);
  });

  // Catches: unmounting one reader aborting a shared in-flight HTTP request needed by another active reader.
  it('ref-counts aborts across shared callers and cancels underlying fetch only when all callers abort', async () => {
    const h = makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      initialRows: [fill('f1', BASE_NOW - 10_000)],
    });

    // Partial abort: aborting `all` keeps underlying request alive for `recent`.
    const gate1 = h.holdNext();
    const cAll = new AbortController();
    const cRecent = new AbortController();
    const pAll = h.loadAll(OWNER_A, cAll.signal);
    const pRecent = h.loadRecent(OWNER_A, cRecent.signal);
    await Promise.resolve();
    await Promise.resolve();
    cAll.abort();
    expect((await pAll).ok).toBe(false);
    expect(gate1.signal()?.aborted).toBe(false);
    gate1.release();
    const resRecent = await pRecent;
    expect(resRecent.ok && resRecent.data.value.map((f) => f.fillId)).toEqual(['f1']);

    // Full abort: aborting all callers cancels the underlying fetch controller.
    const gate2 = h.holdNext();
    const c1 = new AbortController();
    const c2 = new AbortController();
    h.advanceNow(5_000);
    const p1 = h.loadAll(OWNER_A, c1.signal);
    const p2 = h.loadRecent(OWNER_A, c2.signal);
    await Promise.resolve();
    await Promise.resolve();
    c1.abort();
    expect(gate2.signal()?.aborted).toBe(false);
    c2.abort();
    expect(gate2.signal()?.aborted).toBe(true);
    gate2.release();
    expect((await p1).ok).toBe(false);
    expect((await p2).ok).toBe(false);
  });

  const fundingHarness = (rows: VenueFundingPayment[], overlapMs = DAY_MS) =>
    makeHarness({ idOf: (r: VenueFundingPayment) => r.paymentId, timeOf: (r) => Date.parse(r.periodAt), overlapMs, initialRows: rows });
  const fillHarness = (rows: VenueFill[]) =>
    makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      mergeRow: (prev, next) => (next.origin === undefined && prev.origin !== undefined ? { ...next, origin: prev.origin } : next),
      initialRows: rows,
    });
  const idsOf = (one: ApiResult<HistoryEnvelope<VenueFill | VenueFundingPayment>>) =>
    one.ok ? one.data.value.map((row) => ('fillId' in row ? row.fillId : row.paymentId)) : one.reason;
  const HOUR_MS = 3_600_000;
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };

  // Catches: a payment whose rate came late, written under its own older hour, that no poll ever asks for again.
  it('a late funding row comes in with the next poll within a day, and with the next whole read after that', async () => {
    const newest = fundingPayment('hour-0', BASE_NOW - 60_000);
    const h = fundingHarness([newest]);
    await h.loadAll();

    h.addRows(fundingPayment('3-hours-late', BASE_NOW - 3 * HOUR_MS), fundingPayment('30-hours-late', BASE_NOW - 30 * HOUR_MS));
    h.advanceNow(15_000);
    expect(idsOf(await h.loadRecent(OWNER_A, inCompany()))).toEqual(['3-hours-late', 'hour-0']);

    h.advanceNow(600_000);
    expect(idsOf(await h.loadAll(OWNER_A, inCompany()))).toEqual(['30-hours-late', '3-hours-late', 'hour-0']);
    expect(h.calls.map((call) => call.sinceMs)).toEqual([0, BASE_NOW - 60_000 - DAY_MS, 0]);
    expect(idsOf(await h.loadRecent(OWNER_A, inCompany()))).toEqual(['30-hours-late', '3-hours-late', 'hour-0']);
  });

  // Catches: a stop's fill that says "you" for good, because its reason was known a few minutes after it, and a row that the exchange took back.
  it('a whole read brings a late origin, and takes away what the exchange no longer tells of', async () => {
    const h = fillHarness([fill('stop', BASE_NOW - 10 * 60_000), fill('taken-back', BASE_NOW - 9 * 60_000), fill('new', BASE_NOW - 1_000)]);
    await h.loadAll();
    h.setRows([fill('stop', BASE_NOW - 10 * 60_000, { origin: 'stop' }), fill('new', BASE_NOW - 1_000)]);
    h.advanceNow(2_000);
    const poll = await h.loadRecent(OWNER_A, inCompany());
    expect(poll.ok && poll.data.value[0]!.origin).toBeUndefined();
    h.advanceNow(600_000);
    const whole = await h.loadAll(OWNER_A, inCompany());
    expect(idsOf(whole)).toEqual(['stop', 'new']);
    expect(whole.ok && whole.data.value[0]!.origin).toBe('stop');
  });

  // Catches: the desk, where nobody reads the whole list, never hearing of a row that came late.
  it('the last week reads itself again where nobody reads the whole list, and leaves it to the whole list where somebody does', async () => {
    const alone = fillHarness([fill('f1', BASE_NOW - 1_000)]);
    await alone.loadRecent();
    alone.advanceNow(WEEK_WHOLE_MS - 1);
    await alone.loadRecent(OWNER_A, inCompany());
    alone.advanceNow(1);
    await alone.loadRecent(OWNER_A, inCompany());
    expect(alone.calls.map((call) => call.sinceMs)).toEqual([WEEK_AGO, BASE_NOW - 61_000, WEEK_AGO]);

    const both = fillHarness([fill('f1', BASE_NOW - 1_000)]);
    for (let minutes = 0; minutes <= 60; minutes += 10) {
      await both.loadAll(OWNER_A, inCompany());
      both.advanceNow(599_000);
      await both.loadRecent(OWNER_A, inCompany());
      both.advanceNow(1_000);
    }
    expect(both.calls.filter((call) => call.sinceMs === WEEK_AGO)).toHaveLength(0);
  });

  // Catches: an order that is missing after it was sent, because the read behind it shared a request from before it.
  it('a read again at once never takes the answer to a request from before it, whichever reader sent that one', async () => {
    const h = fillHarness([fill('before', BASE_NOW - 5_000)]);
    await h.loadRecent();

    // The whole list is on its way, slowly, when an order is sent and every read starts again.
    const slow = h.holdNext();
    const old = new AbortController();
    const wholeBefore = h.loadAll(OWNER_A, old.signal);
    await settle();
    slow.letOthersPass();
    h.addRows(fill('ordered', BASE_NOW - 1_000));
    const weekAfter = h.loadRecent();
    old.abort();
    const wholeAfter = h.loadAll();
    slow.release();
    expect(idsOf(await weekAfter)).toEqual(['before', 'ordered']);
    expect(idsOf(await wholeAfter)).toEqual(['before', 'ordered']);
    expect(idsOf(await wholeBefore)).toBe('aborted');
    // and both of them shared one
    expect(h.calls).toHaveLength(2);
  });

  // Catches: a slow whole read from before an order that takes the order away again when it lands.
  it('an older answer that lands later takes nothing away and changes nothing back', async () => {
    const h = fillHarness([fill('a', BASE_NOW - 5_000)]);
    await h.loadRecent();
    const slow = h.holdNext();
    const whole = h.loadAll();
    await settle();
    slow.letOthersPass();
    h.setRows([fill('a', BASE_NOW - 5_000, { origin: 'stop' }), fill('b', BASE_NOW - 1_000)]);
    expect(idsOf(await h.loadRecent())).toEqual(['a', 'b']);
    slow.release();
    const landed = await whole;
    expect(idsOf(landed)).toEqual(['a', 'b']);
    expect(landed.ok && landed.data.value[0]!.origin).toBe('stop');
  });

  // Catches: rows of a request that was given up, or of the account before, that come in because the reader under it doesn't listen to its signal.
  it('nothing of a request that was given up is kept, also when it answers all the same', async () => {
    const h = fillHarness([fill('old', BASE_NOW - 5_000)]);
    const deaf = h.holdNext({ deaf: true });
    const gone = new AbortController();
    const first = h.loadAll(OWNER_A, gone.signal);
    await settle();
    gone.abort();
    deaf.release();
    expect(idsOf(await first)).toBe('aborted');
    await settle();
    h.setRows([fill('new', BASE_NOW - 1_000)]);
    expect(idsOf(await h.loadAll())).toEqual(['new']);
    expect(h.calls.map((call) => call.sinceMs)).toEqual([0, 0]);
  });

  // Catches: "Your funding couldn't be read" for up to 15 seconds after a copy's older past came in, or after another account came to stand there.
  it.each([
    ['a reset', (h: ReturnType<typeof fundingHarness>) => h.history.reset(OWNER_A)],
    ['another account', (h: ReturnType<typeof fundingHarness>) => (h.setStanding('acct-2'), h.bumpTurn())],
    ['another person', (h: ReturnType<typeof fundingHarness>) => h.setUser('ben')],
  ])('%s while a read is on its way: it is asked for again, and nobody hears of it', async (_what, changes) => {
    const h = fundingHarness([fundingPayment('before', BASE_NOW - 5_000)]);
    const slow = h.holdNext({ deaf: true });
    const week = h.loadRecent();
    await settle();
    slow.letOthersPass();
    h.setRows([fundingPayment('after', BASE_NOW - 4_000)]);
    changes(h);
    const whole = h.loadAll();
    slow.release();
    expect(idsOf(await week)).toEqual(['after']);
    expect(idsOf(await whole)).toEqual(['after']);
    expect(idsOf(await h.loadAll())).toEqual(['after']);
  });

  // Catches: polls that go alone, one request each and a whole answer every time, or a first read that waits for them.
  it('waits for company only when everybody in the request does', async () => {
    const h = fillHarness([fill('f1', BASE_NOW - 1_000)]);
    await Promise.all([h.loadAll(), h.loadRecent()]);
    h.advanceNow(2_000);
    await Promise.all([h.loadAll(OWNER_A, inCompany()), h.loadRecent(OWNER_A, inCompany())]);
    h.advanceNow(2_000);
    await Promise.all([h.loadRecent(OWNER_A, inCompany()), h.loadAll()]);
    expect(h.calls.map((call) => call.waits)).toEqual([false, true, false]);
  });

  // 500 fills and 500 payments over 90 days, 200 of each in the last week. What it downloads, compressed, before and after: both with the same 304s.
  it('downloads less over a cold open, a switch to the desk and ten minutes with five trades, whole read included', async () => {
    // Realistic varied hex cloids, prices, sizes, fees, and realised PnLs (similar entropy to real Hyperliquid accounts).
    const hex = (n: number) => ((n * 2654435761) >>> 0).toString(16).padStart(8, '0');
    const fills90d: VenueFill[] = Array.from({ length: 500 }, (_, i) => {
      // Spread 500 fills across 90 days with 200 in the last 7 days (realistic active trader)
      const atMs =
        i < 300
          ? BASE_NOW - 90 * DAY_MS + Math.floor((i / 300) * 83 * DAY_MS)
          : BASE_NOW - 7 * DAY_MS + Math.floor(((i - 300) / 200) * (7 * DAY_MS - 30_000));
      return fill(`0x${hex(i + 1)}${hex(i * 17 + 3)}`, atMs, {
        venueClientOrderId: `0x${hex(i * 31 + 7)}${hex(i * 13 + 11)}${hex(i * 7 + 19)}${hex(i * 5 + 23)}`,
        symbol: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP', 'ARB-PERP', 'DOGE-PERP'][i % 6]!,
        side: i % 2 === 0 ? 'buy' : 'sell',
        price: (1000 + ((i * 7919) % 98_000) + ((i * 37) % 99) / 100).toFixed(2),
        amount: (0.0123 + ((i * 997) % 5000) / 10_000).toFixed(4),
        venueFee: (0.15 + ((i * 193) % 800) / 100).toFixed(6),
        builderFee: (0.02 + ((i * 89) % 200) / 100).toFixed(6),
        realisedPnl: ((((i * 613) % 2000) - 950) / 10).toFixed(4),
        positionBefore: ((((i * 389) % 1000) - 500) / 100).toFixed(4),
        origin: i % 4 === 0 ? 'stop' : 'user',
      });
    });
    const funding90d: VenueFundingPayment[] = Array.from({ length: 500 }, (_, i) => {
      const atMs =
        i < 300
          ? BASE_NOW - 90 * DAY_MS + Math.floor((i / 300) * 83 * DAY_MS)
          : BASE_NOW - 7 * DAY_MS + Math.floor(((i - 300) / 200) * (7 * DAY_MS - 120_000));
      return fundingPayment(`${atMs}:${['BTC', 'ETH', 'SOL', 'HYPE'][i % 4]!}:${hex(i + 99)}`, atMs, {
        symbol: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP'][i % 4]!,
        size: (0.1 + ((i * 571) % 4000) / 1000).toFixed(4),
        rate: ((((i * 251) % 400) - 180) / 1_000_000).toFixed(8),
        amount: ((((i * 443) % 1200) - 600) / 100).toFixed(6),
      });
    });

    /** Adds up a run of requests as the page downloads them: the same address with the same rows is a 304, for a first read as for a poll. */
    const sizes = new Map<string, number>();
    const br = (json: string) => {
      const size = sizes.get(json) ?? brSize(json);
      sizes.set(json, size);
      return size;
    };
    const asOf = new Date(BASE_NOW).toISOString();
    const UNCHANGED = `{"status":304,"etag":"W/\\"0123456789abcdef\\"","asOf":"${asOf}"}`;
    const downloads = () => {
      const kept = new Map<string, string>();
      return (calls: readonly RecordedCall[]) => {
        let [bytes, unchanged] = [0, 0];
        for (const { sinceMs, rows } of calls) {
          const said = JSON.stringify({ value: rows, asOf, venueId: 'hyperliquid', account: 'acct-1' });
          const address = `${String(rows[0] !== undefined && 'fillId' in (rows[0] as object))}:${sinceMs}`;
          if (kept.get(address) === said) unchanged += 1;
          else bytes += br(said);
          kept.set(address, said);
        }
        return { requests: calls.length, unchanged, bytes: bytes + unchanged * br(UNCHANGED) };
      };
    };

    const fh = makeHarness({ idOf: (r: VenueFill) => r.fillId, timeOf: (r) => Date.parse(r.filledAt), initialRows: fills90d });
    const ph = fundingHarness(funding90d);
    let [fillsNow, fundingNow] = [fills90d, funding90d];
    const was: RecordedCall[] = [];
    /** One read as the page made it before, and as it makes it now. */
    const both = async (of: 'fills' | 'funding', who: 'all' | 'recent', signal = new AbortController().signal) => {
      const sinceMs = who === 'all' ? 0 : WEEK_AGO;
      const rows =
        of === 'fills'
          ? fillsNow.filter((f) => Date.parse(f.filledAt) >= sinceMs)
          : fundingNow.filter((p) => Date.parse(p.periodAt) >= sinceMs);
      was.push({ owner: OWNER_A, sinceIso: '', sinceMs, waits: waits(signal), rows });
      const h = of === 'fills' ? fh : ph;
      await (who === 'all' ? h.loadAll(OWNER_A, signal, 15_000) : h.loadRecent(OWNER_A, signal, of === 'fills' ? 2_000 : 15_000));
    };
    const pass = (ms: number) => (fh.advanceNow(ms), ph.advanceNow(ms));
    const [before, after] = [downloads(), downloads()];
    const part = () => {
      const now = { before: before(was.splice(0)), after: after([...fh.calls.splice(0), ...ph.calls.splice(0)]) };
      return { ...now, saved: `${(100 * (1 - now.after.bytes / now.before.bytes)).toFixed(1)}%` };
    };

    await both('fills', 'all');
    await both('funding', 'all');
    pass(10);
    await both('fills', 'recent');
    await both('funding', 'recent');
    const coldOpen = part();

    pass(3_000);
    await both('fills', 'recent');
    await both('funding', 'recent');
    const desk = part();

    // fills every 2 seconds, funding every 14, five new fills and one new payment, and both whole lists at the end
    for (let step = 1; step <= 300; step += 1) {
      pass(2_000);
      const at = BASE_NOW + 3_010 + step * 2_000 - 500;
      if (step % 60 === 30) {
        const one = fill(`live-${step}`, at);
        fillsNow = [...fillsNow, one];
        fh.addRows(one);
      }
      await both('fills', 'recent', inCompany());
      if (step % 7 !== 0) continue;
      if (step === 154) {
        const one = fundingPayment('live', at);
        fundingNow = [...fundingNow, one];
        ph.addRows(one);
      }
      await both('funding', 'recent', inCompany());
    }
    await both('fills', 'all', inCompany());
    await both('funding', 'all', inCompany());
    const wholeReads = [...fh.calls, ...ph.calls].filter((call) => call.sinceMs === 0).length;
    const tenMinutes = part();
    if (process.env.BENCH === '1') console.log(JSON.stringify({ unchangedPart: br(UNCHANGED), coldOpen, desk, tenMinutes }, null, 2));

    expect(coldOpen.after.requests).toBe(2);
    expect(coldOpen.after.bytes).toBeLessThan(coldOpen.before.bytes * 0.75);
    // An unchanged week was a 304 already. Asking for the newest part is a new address, so its first answer is a whole one, once, and a small one.
    expect(desk.before.unchanged).toBe(2);
    expect(desk.after.bytes).toBeLessThan(2_000);
    expect(wholeReads).toBe(2);
    expect(tenMinutes.after.unchanged).toBeGreaterThan(300);
    expect(tenMinutes.after.bytes).toBeLessThan(tenMinutes.before.bytes * 0.6);
    const sum = (when: 'before' | 'after') => coldOpen[when].bytes + desk[when].bytes + tenMinutes[when].bytes;
    expect(sum('after')).toBeLessThan(sum('before') * 0.65);

    const [fills, funding] = [await fh.loadAll(), await ph.loadAll()];
    expect(fills.ok && fills.data.value).toHaveLength(505);
    expect(funding.ok && funding.data.value).toHaveLength(501);
  });
});

// Integration test with real `account.ts` (`readFills`, `funding`, `loadAllFills`, `loadAllFunding`, `resetFillsAndFunding`, `resetFundingHistory`) + `shared-read`.
describe('account.ts integration with shared-read', () => {
  it('dedupes Cold Open and runs incremental 2s polls + reloadAllVenueReads cleanly', async () => {
    vi.useFakeTimers({ now: BASE_NOW });
    try {
      const fillsCalls: string[] = [];
      const fundingCalls: string[] = [];
      const liveFills: VenueFill[] = [fill('old', BASE_NOW - 20 * DAY_MS), fill('recent-1', BASE_NOW - 120_000)];
      const liveFunding: VenueFundingPayment[] = [
        fundingPayment('fund-old', BASE_NOW - 20 * DAY_MS),
        fundingPayment('fund-1', BASE_NOW - 120_000),
      ];
      const fakeVenue = {
        fills: async (_owner: string, sinceIso: string) => {
          fillsCalls.push(sinceIso);
          const sinceMs = Date.parse(sinceIso);
          return {
            ok: true as const,
            data: { value: liveFills.filter((f) => Date.parse(f.filledAt) >= sinceMs), asOf: new Date(Date.now()).toISOString() },
          };
        },
        fundingPayments: async (_owner: string, sinceIso: string) => {
          fundingCalls.push(sinceIso);
          const sinceMs = Date.parse(sinceIso);
          return {
            ok: true as const,
            data: { value: liveFunding.filter((p) => Date.parse(p.periodAt) >= sinceMs), asOf: new Date(Date.now()).toISOString() },
          };
        },
      };

      const { loadAllFills, loadAllFunding, resetFillsAndFunding, resetFundingHistory } = await import('./account');
      resetFillsAndFunding();

      // Cold Open: `loadAllFills` + `loadAllFunding`
      const allF = await loadAllFills(fakeVenue as never, OWNER_A, new AbortController().signal);
      const allP = await loadAllFunding(fakeVenue as never, OWNER_A, new AbortController().signal);
      expect(allF.ok && allF.data.value).toHaveLength(2);
      expect(allP.ok && allP.data.value).toHaveLength(2);
      expect(fillsCalls).toEqual(['1970-01-01T00:00:00.000Z']);
      expect(fundingCalls).toEqual(['1970-01-01T00:00:00.000Z']);

      // Simulate `copy.grew()` funding backfill reset -> funding fetches BEGINNING again, fills stays incremental!
      liveFunding.unshift(fundingPayment('fund-backfill', BASE_NOW - 60 * DAY_MS));
      resetFundingHistory(OWNER_A);
      const [afterF, afterP] = await Promise.all([
        loadAllFills(fakeVenue as never, OWNER_A, new AbortController().signal),
        loadAllFunding(fakeVenue as never, OWNER_A, new AbortController().signal),
      ]);
      expect(afterF.ok && afterF.data.value).toHaveLength(2);
      expect(afterP.ok && afterP.data.value.map((p) => p.paymentId)).toEqual(['fund-backfill', 'fund-old', 'fund-1']);
      expect(fillsCalls[1]).toBe(new Date(Math.floor((BASE_NOW - 120_000 - 60_000) / 1000) * 1000).toISOString());
      expect(fundingCalls[1]).toBe('1970-01-01T00:00:00.000Z');
      resetFillsAndFunding();
    } finally {
      vi.useRealTimers();
    }
  });
});
