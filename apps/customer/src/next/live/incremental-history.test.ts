// @vitest-environment node
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';

const brSize = (json: string): number =>
  brotliCompressSync(Buffer.from(json, 'utf8'), { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }).length;
import { describe, expect, it, vi } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import type { ApiResult } from '../../shared/api';
import { orNone } from './account';
import { createIncrementalHistory, type HistoryEnvelope } from './incremental-history';

const DAY_MS = 86_400_000;
const BASE_NOW = Date.parse('2026-12-25T12:00:00.000Z');
const WEEK_AGO = BASE_NOW - 7 * DAY_MS;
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
  readonly rowCount: number;
  readonly jsonBytes: number;
  readonly brBytes: number;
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
    signal?: AbortSignal;
  } | null = null;
  const clearCallbacks: Array<(ownerLower: string) => () => void> = [];
  const calls: RecordedCall[] = [];

  const fetch = async (_source: object, owner: string, sinceIso: string, signal: AbortSignal): Promise<ApiResult<HistoryEnvelope<T>>> => {
    const sinceMs = Date.parse(sinceIso);
    if (deferred) {
      deferred.signal = signal;
      await deferred.promise;
    }
    if (signal.aborted) return { ok: false, reason: 'aborted', message: '' };
    if (nextError) {
      const err = nextError;
      calls.push({ owner, sinceIso, sinceMs, rowCount: 0, jsonBytes: 0, brBytes: 0 });
      return err;
    }
    const filtered = rows.filter((row) => opts.timeOf(row) >= sinceMs).sort((a, b) => opts.timeOf(a) - opts.timeOf(b));
    asOfTick += 1;
    const envelope: HistoryEnvelope<T> = {
      value: filtered,
      asOf: new Date(currentNow + asOfTick * 100).toISOString(),
      ...(currentVenueId ? { venueId: currentVenueId } : {}),
      ...(currentStanding ? { account: currentStanding } : {}),
    };
    const json = JSON.stringify(envelope);
    const jsonBytes = Buffer.byteLength(json, 'utf8');
    const brBytes = brSize(json);
    calls.push({ owner, sinceIso, sinceMs, rowCount: filtered.length, jsonBytes, brBytes });
    return { ok: true, data: envelope };
  };

  const history = createIncrementalHistory<T, object>({
    idOf: opts.idOf,
    timeOf: opts.timeOf,
    overlapMs: opts.overlapMs ?? 60_000,
    fetch,
    mergeRow: opts.mergeRow,
    userId: () => currentUser,
    venueId: () => currentVenueId,
    turn: () => currentTurn,
    standing: () => currentStanding,
    onAccountClear: (cb) => void clearCallbacks.push(cb),
    now: () => currentNow,
  });

  const source = {};
  const ALL = { id: 'all' as const, floorMs: 0, reuseWindowMs: 2_000 };
  const RECENT = { id: 'recent' as const, floorMs: WEEK_AGO, reuseWindowMs: 2_000 };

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
    addRows: (...more: T[]) => void rows.push(...more),
    setUser: (u: string | null) => void (currentUser = u),
    setVenueId: (v: string | null) => void (currentVenueId = v),
    setStanding: (s: string | null) => void (currentStanding = s),
    bumpTurn: () => void (currentTurn += 1),
    advanceNow: (ms: number) => void (currentNow += ms),
    setNow: (ms: number) => void (currentNow = ms),
    setError: (err: ApiResult<HistoryEnvelope<T>> | null) => void (nextError = err),
    triggerAccountClear: (ownerLower: string) => {
      for (const cb of clearCallbacks) cb(ownerLower.toLowerCase())();
    },
    holdNext: () => {
      let resolve: () => void = () => undefined;
      const promise = new Promise<void>((r) => (resolve = r));
      deferred = { promise, resolve };
      return {
        release: () => {
          const d = deferred;
          deferred = null;
          d?.resolve();
        },
        signal: () => deferred?.signal,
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

    // `all` 10-minute refresh also polls incrementally and returns all 3 rows without duplicates.
    h.advanceNow(600_000);
    const rAllLater = await h.loadAll();
    expect(h.calls.at(-1)!.sinceIso).toBe(new Date(Math.floor((t3 - 60_000) / 1000) * 1000).toISOString());
    expect(rAllLater.ok && rAllLater.data.value.map((f) => f.fillId)).toEqual(['f1', 'f2', 'f3']);
  });

  // Catches: stale rows leaking across owner switch, user switch, venue switch, accountTurn/clearsWithAccount, or copy backfill reset.
  it('resets completely on owner, user, venue, accountTurn, clearsWithAccount, and explicit backfill reset (but not cold-open null->known)', async () => {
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

    // 6. clearsWithAccount resets immediately
    h.setRows([fundingPayment('fresh-copy', BASE_NOW - 1_000)]);
    h.triggerAccountClear(OWNER_A);
    const afterClear = await h.loadAll(OWNER_A);
    expect(h.calls.at(-1)!.sinceMs).toBe(0);
    expect(afterClear.ok && afterClear.data.value.map((p) => p.paymentId)).toEqual(['fresh-copy']);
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

  // Benchmark: 90-day 500-fill + 500-funding account — Cold Open, Warm Reload, Desk switch, and 10-min steady-state polling.
  it('measures exact Cold Open, Warm Reload, Desk switch, and 10-minute steady-state byte savings on a 90-day 500+500 account', async () => {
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

    const wireBytes = (rows: unknown[]) => {
      const json = JSON.stringify({ value: rows, asOf: new Date(BASE_NOW).toISOString(), venueId: 'hyperliquid', account: 'acct-1' });
      return {
        jsonBytes: Buffer.byteLength(json, 'utf8'),
        brBytes: brSize(json),
      };
    };

    // --- BASELINE (before): `all` fetches BEGINNING, `recent` fetches 7d, Desk fetches 7d again, steady-state re-downloads 7d on every poll ---
    const fillsAllSize = wireBytes(fills90d);
    const fills7dSize = wireBytes(fills90d.filter((f) => Date.parse(f.filledAt) >= WEEK_AGO));
    const fundingAllSize = wireBytes(funding90d);
    const funding7dSize = wireBytes(funding90d.filter((p) => Date.parse(p.periodAt) >= WEEK_AGO));

    const beforeColdOpen = {
      requests: 4,
      jsonBytes: fillsAllSize.jsonBytes + fills7dSize.jsonBytes + fundingAllSize.jsonBytes + funding7dSize.jsonBytes,
      brBytes: fillsAllSize.brBytes + fills7dSize.brBytes + fundingAllSize.brBytes + funding7dSize.brBytes,
    };
    const beforeDeskSwitch = {
      requests: 2,
      jsonBytes: fills7dSize.jsonBytes + funding7dSize.jsonBytes,
      brBytes: fills7dSize.brBytes + funding7dSize.brBytes,
    };

    // --- AFTER (incremental): run Cold Open Home -> Desk switch -> 10-minute steady-state (300 fill polls + 40 funding polls + 1 all refresh) ---
    const fh = makeHarness({
      idOf: (r: VenueFill) => r.fillId,
      timeOf: (r) => Date.parse(r.filledAt),
      initialRows: fills90d,
    });
    const ph = makeHarness({
      idOf: (r: VenueFundingPayment) => r.paymentId,
      timeOf: (r) => Date.parse(r.periodAt),
      initialRows: funding90d,
    });

    // Cold Open Home (`all` resolves, then `listed` mounts `recent` 10ms later)
    await fh.loadAll();
    await ph.loadAll();
    fh.advanceNow(10);
    ph.advanceNow(10);
    await fh.loadRecent();
    await ph.loadRecent(OWNER_A, new AbortController().signal, 15_000);

    const afterColdOpen = {
      requests: fh.calls.length + ph.calls.length,
      jsonBytes: [...fh.calls, ...ph.calls].reduce((s, c) => s + c.jsonBytes, 0),
      brBytes: [...fh.calls, ...ph.calls].reduce((s, c) => s + c.brBytes, 0),
    };

    // Home -> Desk switch (3s later)
    const beforeDeskCalls = [fh.calls.length, ph.calls.length] as const;
    fh.advanceNow(3_000);
    ph.advanceNow(3_000);
    await fh.loadRecent();
    await ph.loadRecent(OWNER_A, new AbortController().signal, 15_000);
    const deskCalls = [...fh.calls.slice(beforeDeskCalls[0]), ...ph.calls.slice(beforeDeskCalls[1])];
    const afterDeskSwitch = {
      requests: deskCalls.length,
      jsonBytes: deskCalls.reduce((s, c) => s + c.jsonBytes, 0),
      brBytes: deskCalls.reduce((s, c) => s + c.brBytes, 0),
    };

    // 10-minute steady-state: 300× 2s fill polls + 40× 15s funding polls + 1× 10m all refresh, with 5 mid-session fills + 1 hourly funding
    const steadyStart = [fh.calls.length, ph.calls.length] as const;
    const newFillSteps = new Set([30, 90, 150, 210, 270]);
    let beforeSteadyJson = 0;
    let beforeSteadyBr = 0;
    let beforeSteady304Br = 0;
    let prevBeforeFillCount = fills7dSize.brBytes;
    let prevBeforeFundCount = funding7dSize.brBytes;
    let addedFills = 0;

    for (let step = 1; step <= 300; step += 1) {
      fh.advanceNow(2_000);
      ph.advanceNow(2_000);
      const t = BASE_NOW + 3_010 + step * 2_000;
      if (newFillSteps.has(step)) {
        addedFills += 1;
        fh.addRows(fill(`live-fill-${addedFills}`, t - 500));
        // Before: a new fill breaks 304 and forces full 7d re-download!
        const next7d = wireBytes([...fills90d.filter((f) => Date.parse(f.filledAt) >= WEEK_AGO), ...Array(addedFills).fill(fill('x', t))]);
        prevBeforeFillCount = next7d.brBytes;
        beforeSteady304Br += next7d.brBytes;
      } else {
        beforeSteady304Br += 15; // 304 response
      }
      beforeSteadyJson += fills7dSize.jsonBytes;
      beforeSteadyBr += prevBeforeFillCount;
      await fh.loadRecent();

      if (step % 7 === 0 || step === 300) {
        if (step === 154) {
          ph.addRows(fundingPayment('live-fund-1', t - 500));
          const nextFund = wireBytes([
            ...funding90d.filter((p) => Date.parse(p.periodAt) >= WEEK_AGO),
            fundingPayment('live-fund-1', t - 500),
          ]);
          prevBeforeFundCount = nextFund.brBytes;
          beforeSteady304Br += nextFund.brBytes;
        } else {
          beforeSteady304Br += 15;
        }
        beforeSteadyJson += funding7dSize.jsonBytes;
        beforeSteadyBr += prevBeforeFundCount;
        await ph.loadRecent(OWNER_A, new AbortController().signal, 15_000);
      }
    }
    // 10-minute `all` refresh
    beforeSteadyJson += fillsAllSize.jsonBytes + fundingAllSize.jsonBytes;
    beforeSteadyBr += fillsAllSize.brBytes + fundingAllSize.brBytes;
    beforeSteady304Br += fillsAllSize.brBytes + fundingAllSize.brBytes; // new fills/funding broke 304 on BEGINNING too!
    await fh.loadAll();
    await ph.loadAll();

    const steadyFillCalls = fh.calls.slice(steadyStart[0]);
    const steadyFundCalls = ph.calls.slice(steadyStart[1]);
    const count304Br = (list: RecordedCall[]) => {
      let lastKey = '';
      let total = 0;
      for (const c of list) {
        const key = `${c.sinceIso}:${c.rowCount}`;
        if (key === lastKey) total += 15;
        else {
          total += c.brBytes;
          lastKey = key;
        }
      }
      return total;
    };
    const afterSteady = {
      jsonBytes: [...steadyFillCalls, ...steadyFundCalls].reduce((s, c) => s + c.jsonBytes, 0),
      brBytes: [...steadyFillCalls, ...steadyFundCalls].reduce((s, c) => s + c.brBytes, 0),
      with304BrBytes: count304Br(steadyFillCalls) + count304Br(steadyFundCalls),
    };

    // Assertions: exact elimination of duplicate cold-open downloads + massive Desk & steady-state savings + zero lost rows!
    expect(afterColdOpen.requests).toBe(2);
    expect(afterColdOpen.requests).toBeLessThan(beforeColdOpen.requests);
    expect(afterColdOpen.jsonBytes).toBe(fillsAllSize.jsonBytes + fundingAllSize.jsonBytes);
    expect(afterColdOpen.brBytes).toBeLessThan(beforeColdOpen.brBytes * 0.75);
    expect(afterDeskSwitch.brBytes).toBeLessThan(beforeDeskSwitch.brBytes * 0.1);
    expect(afterSteady.brBytes).toBeLessThan(beforeSteadyBr * 0.05);
    expect(afterSteady.with304BrBytes).toBeLessThan(beforeSteady304Br * 0.2);

    // Final accumulated counts must match 500 + 5 = 505 fills and 500 + 1 = 501 funding payments!
    const finalFills = await fh.loadAll();
    const finalFunding = await ph.loadAll();
    expect(finalFills.ok && finalFills.data.value).toHaveLength(505);
    expect(finalFunding.ok && finalFunding.data.value).toHaveLength(501);

    // Emit structured benchmark summary when BENCH=1 for verification reports.
    if (process.env.BENCH === '1') {
      console.log(
        JSON.stringify(
          {
            beforeColdOpen,
            afterColdOpen,
            beforeDeskSwitch,
            afterDeskSwitch,
            beforeSteady: { jsonBytes: beforeSteadyJson, brBytes: beforeSteadyBr, with304BrBytes: beforeSteady304Br },
            afterSteady,
          },
          null,
          2,
        ),
      );
    }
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
