import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  decodeVenueWire,
  isLastingWire,
  venueWireText,
  type AsOf,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueMarket,
  type UserVenuePosition,
  type VenueCandle,
  type VenueIntent,
  type VenuePerpetualPrice,
  type VenueSignature,
  type VenueSigner,
} from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { HL_TESTNET_WALLET_CHAIN_ID, userVenueHandler } from '@intafaced/venue-hyperliquid';
import { HttpUserVenue } from './http-user-venue.js';

const RULE = Object.freeze({ known: true as const, value: 'While live prices are away you can only cancel.' });

function makeMarketRow(opts: {
  readonly symbol: string;
  readonly mark: string | null;
  readonly at: Date;
  readonly status?: 'trading' | 'cancel_only';
  readonly makerBps?: string;
  readonly maxOrderQty?: string | null;
  readonly feedKnown?: boolean;
  readonly extraNote?: string;
}): UserVenueMarket {
  const { symbol, mark, at, status = 'trading', makerBps = '1.5', maxOrderQty = null, feedKnown = true, extraNote } = opts;
  const row = partial<UserVenueMarket>({
    symbol,
    kind: 'perpetual',
    status,
    makerFeeBps: Object.freeze({ known: true as const, value: parseAmount(makerBps) }),
    maxOrderQty: maxOrderQty === null ? null : parseAmount(maxOrderQty),
    mark: mark === null ? Object.freeze({ known: false as const }) : Object.freeze({ known: true as const, value: parseAmount(mark) }),
    index: mark === null ? Object.freeze({ known: false as const }) : Object.freeze({ known: true as const, value: parseAmount(mark) }),
    feed: feedKnown
      ? Object.freeze({ known: true as const, value: Object.freeze({ state: 'live', lastOracleUpdateAt: at, staleRule: RULE }) })
      : Object.freeze({ known: false as const }),
  });
  if (extraNote !== undefined) Reflect.set(row, 'extraNote', extraNote);
  return Object.freeze(row);
}

function makePerpPrice(opts: {
  readonly symbol: string;
  readonly mark: string;
  readonly open?: string;
  readonly pricesOf?: Date;
}): VenuePerpetualPrice {
  return partial<VenuePerpetualPrice>({
    symbol: opts.symbol,
    markPrice: parseAmount(opts.mark),
    indexPrice: parseAmount(opts.mark),
    ...(opts.open !== undefined ? { openPrice: parseAmount(opts.open) } : {}),
    ...(opts.pricesOf !== undefined ? { pricesOf: opts.pricesOf } : {}),
  });
}

describe('HTTP transport field-level row deltas (userVenueHandler <-> HttpUserVenue)', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      s.closeAllConnections();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function startMockServer(state: {
    now: Date;
    reportedAt: Date | null | undefined;
    marketsByAccount: Map<string, readonly UserVenueMarket[]>;
    perpPrices: readonly VenuePerpetualPrice[];
    candles?: readonly VenueCandle[];
    positions?: readonly UserVenuePosition[];
  }) {
    const stats = { requests: 0, s304: 0, delta: 0, full: 0, deltaBytes: 0, fullBytes: 0, lastHeaders: {} as Record<string, unknown> };
    const venue = partial<Parameters<typeof userVenueHandler>[0]>({
      venue: partial<Parameters<typeof userVenueHandler>[0]['venue']>({
        id: 'delta-sim',
        displayName: 'Delta Sim',
        kind: 'external-dex',
        proofLevel: 'simulator',
        practice: true,
      }),
      markets: async (account: UserVenueAccount | null) => {
        const key = account ? account.owner.toLowerCase() : '';
        const value = state.marketsByAccount.get(key) ?? state.marketsByAccount.get('') ?? Object.freeze([]);
        return Object.freeze({
          venueId: 'delta-sim',
          ...(account ? { account: key } : {}),
          value,
          asOf: state.now,
          ...(state.reportedAt !== undefined ? { reportedAt: state.reportedAt } : {}),
        });
      },
      candles: async () => ({
        venueId: 'delta-sim',
        value: state.candles ?? Object.freeze([]),
        asOf: state.now,
        ...(state.reportedAt !== undefined ? { reportedAt: state.reportedAt } : {}),
      }),
      perpetualPrices: async () =>
        Object.freeze({
          venueId: 'delta-sim',
          value: state.perpPrices,
          asOf: state.now,
          ...(state.reportedAt !== undefined ? { reportedAt: state.reportedAt } : {}),
        }),
      positions: async (account: UserVenueAccount) =>
        Object.freeze({
          venueId: 'delta-sim',
          account: account.owner.toLowerCase(),
          value: state.positions ?? Object.freeze([]),
          asOf: state.now,
          ...(state.reportedAt !== undefined ? { reportedAt: state.reportedAt } : {}),
        }),
    });
    const raw = userVenueHandler(venue, { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null });
    const server = http.createServer((req, res) => {
      stats.requests += 1;
      stats.lastHeaders = { ...req.headers };
      const origWH = res.writeHead.bind(res);
      const origEnd = res.end.bind(res);
      let code = 0;
      let hdrs: Record<string, unknown> = {};
      Reflect.set(res, 'writeHead', (statusCode: number, headers?: Record<string, unknown>) => {
        code = statusCode;
        hdrs = headers ?? {};
        return Reflect.apply(origWH, res, [statusCode, headers]);
      });
      Reflect.set(res, 'end', (body?: string | Buffer) => {
        const bytes = body ? Buffer.byteLength(body) : 0;
        if (code === 304) stats.s304 += 1;
        else if (hdrs['x-venue-rows-base']) {
          stats.delta += 1;
          stats.deltaBytes += bytes;
        } else {
          stats.full += 1;
          stats.fullBytes += bytes;
        }
        return Reflect.apply(origEnd, res, [body]);
      });
      raw(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    servers.push(server);
    const { port } = server.address() as { port: number };
    return { url: `http://127.0.0.1:${port}`, stats };
  }

  // Catches: reusing a different window, losing an older correction or a timestamp, or sending the whole chart on each tick.
  it('round-trips candles through full, unchanged, repaired and rolled windows', async () => {
    const now = new Date('2026-12-29T04:00:00Z');
    const bar = (i: number) =>
      Object.freeze({
        openAt: new Date(now.getTime() + i * 60_000),
        openPrice: parseAmount('100'),
        highPrice: parseAmount('102'),
        lowPrice: parseAmount('99'),
        closePrice: parseAmount('101'),
        baseVolume: parseAmount('1.23'),
      });
    const state = {
      now,
      reportedAt: now,
      marketsByAccount: new Map<string, readonly UserVenueMarket[]>(),
      perpPrices: [],
      candles: Object.freeze(Array.from({ length: 12 }, (_, i) => bar(i))),
    };
    const { url, stats } = await startMockServer(state);
    const client = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5_000 });
    const read = (symbol = 'BTC-PERP') => client.candles!(symbol, '1m', { limit: 12, soFar: true });
    const first = await read();
    expect(first.value).toEqual(state.candles);
    state.now = new Date(now.getTime() + 2_000);
    state.reportedAt = new Date(now.getTime() + 1_000);
    expect(await read()).toMatchObject({ value: first.value, asOf: state.now, reportedAt: state.reportedAt });
    expect(stats.s304).toBe(1);
    state.candles = Object.freeze(
      state.candles.map((row, i) =>
        i === 3 ? { ...row, baseVolume: parseAmount('3.00000001') } : i === 11 ? { ...row, closePrice: parseAmount('100.12345678') } : row,
      ),
    );
    const fixed = await read();
    expect(fixed.value).toEqual(state.candles);
    expect(fixed.value[2]).toBe(first.value[2]);
    expect(stats.delta).toBe(1);
    expect(stats.deltaBytes).toBeLessThan(stats.fullBytes);
    const before = stats.full;
    state.candles = Object.freeze([...state.candles.slice(1), bar(12)]);
    expect((await read()).value).toEqual(state.candles);
    expect(stats.full).toBe(before + 1);
    expect((await read('ETH-PERP')).value).toEqual(state.candles);
    expect(stats.full).toBe(before + 2);
  });

  // Catches: changed fields, removed optional fields, added fields, missing vs null vs { known: false }, timestamps, and lastingWire reuse.
  it('round-trips changed, added, removed, null, unknown, and timestamp fields bit-identically with lastingWire row identity preserved', async () => {
    const t0 = new Date('2026-12-29T04:00:00.000Z');
    const t1 = new Date('2026-12-29T04:00:03.000Z');
    const t2 = new Date('2026-12-29T04:00:06.000Z');
    const t3 = new Date('2026-12-29T04:00:09.000Z');

    const initialMarkets = Object.freeze([
      makeMarketRow({ symbol: 'BTC-PERP', mark: '100', at: t0, extraNote: 'promo' }),
      makeMarketRow({ symbol: 'ETH-PERP', mark: '200', at: t0, maxOrderQty: null }),
      makeMarketRow({ symbol: 'SOL-PERP', mark: '300', at: t0, feedKnown: true }),
      makeMarketRow({ symbol: 'ARB-PERP', mark: '400', at: t0 }),
    ]);
    const initialPerps = Object.freeze([
      makePerpPrice({ symbol: 'ARB-PERP', mark: '400', open: '395' }),
      makePerpPrice({ symbol: 'BTC-PERP', mark: '100', open: '99', pricesOf: t0 }),
      makePerpPrice({ symbol: 'ETH-PERP', mark: '200', open: '198' }),
      makePerpPrice({ symbol: 'SOL-PERP', mark: '300', open: '299' }),
    ]);
    const state = {
      now: t0,
      reportedAt: t0 as Date | null | undefined,
      marketsByAccount: new Map<string, readonly UserVenueMarket[]>([['', initialMarkets]]),
      perpPrices: initialPerps,
    };
    const { url, stats } = await startMockServer(state);
    const client = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5_000 });

    // 1. Initial full load
    const m0 = await client.markets(null);
    const p0 = await client.perpetualPrices!();
    expect(stats.full).toBe(3); // /venue + /markets + /perpetual-prices
    expect(isLastingWire(m0.value)).toBe(true);
    expect(m0.asOf.getTime()).toBe(t0.getTime());
    expect(m0.reportedAt?.getTime()).toBe(t0.getTime());

    // 2. Unchanged -> HTTP 304 with live asOf & reportedAt: null
    state.now = t1;
    state.reportedAt = null;
    const m1 = await client.markets(null);
    expect(stats.s304).toBe(1);
    expect(m1.value).toBe(m0.value);
    expect(m1.asOf.getTime()).toBe(t1.getTime());
    expect(m1.reportedAt).toBeNull();

    // 3. Field changes + missing/removed field + unknown { known: false } + null -> value + omitted reportedAt
    state.now = t2;
    state.reportedAt = undefined;
    const nextMarkets = Object.freeze([
      // Row 0: REMOVED optional field `extraNote` -> must fall back to full row and omit `extraNote`!
      makeMarketRow({ symbol: 'BTC-PERP', mark: '101.25', at: t2 }),
      // Row 1: CHANGED `maxOrderQty` null -> '50' + `mark` changed -> field patch
      makeMarketRow({ symbol: 'ETH-PERP', mark: '201', at: t2, maxOrderQty: '50' }),
      // Row 2: CHANGED `mark` to { known: false } and `feed` to { known: false } -> field patch preserving unknown vs null
      makeMarketRow({ symbol: 'SOL-PERP', mark: null, at: t2, feedKnown: false }),
      // Row 3: UNCHANGED -> exact object identity preserved!
      initialMarkets[3]!,
    ]);
    state.marketsByAccount.set('', nextMarkets);

    const m2 = await client.markets(null);
    expect(stats.delta).toBe(1);
    expect(m2.asOf.getTime()).toBe(t2.getTime());
    expect('reportedAt' in m2).toBe(false);
    // Row 3 kept exact reference identity for downstream UserVenueDoor caching (#20001)!
    expect(m2.value[3]).toBe(m0.value[3]);
    // Row 0 removed `extraNote` cleanly!
    expect('extraNote' in (m2.value[0] ?? {})).toBe(false);
    expect(m2.value[0]?.mark).toEqual({
      known: true,
      value: parseAmount('101.25'),
    });
    // Row 1 null -> amount
    expect(m2.value[1]?.maxOrderQty).toBe(parseAmount('50'));
    // Row 2 unknown ({ known: false }) distinct from null
    expect(m2.value[2]?.mark).toEqual({ known: false });
    expect(m2.value[2]?.feed).toEqual({ known: false });

    // Compare byte-for-byte with an old client (no x-venue-rows-delta header) via venueWireText!
    const oldRes = await globalThis.fetch(`${url}/markets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account: null }),
    });
    expect(oldRes.headers.get('x-venue-rows-base')).toBeNull();
    const oldDecoded = decodeVenueWire<AsOf<readonly UserVenueMarket[]>>(await oldRes.json());
    expect(venueWireText(m2)).toBe(venueWireText(oldDecoded));

    // 4. Unfrozen perpetualPrices rows: BTC-PERP removes `pricesOf` (recovered from away), ARB/ETH/SOL recreated with same values (must be skipped in patch!)
    state.now = t3;
    state.reportedAt = t3;
    state.perpPrices = Object.freeze([
      makePerpPrice({ symbol: 'ARB-PERP', mark: '400', open: '395' }),
      makePerpPrice({ symbol: 'BTC-PERP', mark: '101.25', open: '99' }), // pricesOf removed!
      makePerpPrice({ symbol: 'ETH-PERP', mark: '200', open: '198' }),
      makePerpPrice({ symbol: 'SOL-PERP', mark: '300', open: '299' }),
    ]);
    const p1 = await client.perpetualPrices!();
    expect(stats.delta).toBe(2);
    expect(p1.value[0]).toBe(p0.value[0]); // identical unfrozen row skipped -> reused!
    expect(p1.value[2]).toBe(p0.value[2]);
    expect(p1.value[3]).toBe(p0.value[3]);
    expect('pricesOf' in p1.value[1]!).toBe(false);
    expect((p1.value[1] as VenuePerpetualPrice).markPrice).toBe(parseAmount('101.25'));
  });

  // Catches: stale/evicted ETag or old client (`x-venue-rows-delta: 1` or absent) breaking or returning corrupt deltas.
  it('supports old clients (no delta header and delta v1) and recovers cleanly from evicted stale ETags', async () => {
    const t0 = new Date('2026-12-29T04:00:00.000Z');
    const steady = [
      makeMarketRow({ symbol: 'ETH-PERP', mark: '200', at: t0 }),
      makeMarketRow({ symbol: 'SOL-PERP', mark: '300', at: t0 }),
      makeMarketRow({ symbol: 'ARB-PERP', mark: '400', at: t0 }),
    ] as const;
    const makeList = (tick: number) => {
      const at = new Date(t0.getTime() + tick * 1_000);
      return Object.freeze([makeMarketRow({ symbol: 'BTC-PERP', mark: String(100 + tick), at }), ...steady]);
    };
    const state = {
      now: t0,
      reportedAt: t0 as Date | null | undefined,
      marketsByAccount: new Map<string, readonly UserVenueMarket[]>([['', makeList(0)]]),
      perpPrices: Object.freeze([]),
    };
    const { url } = await startMockServer(state);
    const client = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5_000 });

    const first = await client.markets(null);
    expect(first.value).toHaveLength(4);

    // v1 client receives kind=0 full row replacement (never kind=1 field patch).
    const r0 = await globalThis.fetch(`${url}/markets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account: null }),
    });
    const etag0 = r0.headers.get('etag')!;
    state.now = new Date(t0.getTime() + 1_000);
    state.marketsByAccount.set('', makeList(1));
    const rv1 = await globalThis.fetch(`${url}/markets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'if-none-match': etag0, 'x-venue-rows-delta': '1' },
      body: JSON.stringify({ account: null }),
    });
    expect(rv1.headers.get('x-venue-rows-base')).toBe(etag0);
    const bodyV1 = (await rv1.json()) as { patch: [number, number, Record<string, unknown>][] };
    expect(bodyV1.patch).toHaveLength(1);
    expect(bodyV1.patch[0]![1]).toBe(0);
    expect(bodyV1.patch[0]![2].symbol).toBe('BTC-PERP');

    // Advance 70 distinct versions (> MAX_DELTA_BASES=64) so client's cached ETag is evicted from server deltaBases!
    for (let k = 2; k <= 70; k += 1) {
      state.now = new Date(t0.getTime() + k * 1_000);
      state.marketsByAccount.set('', makeList(k));
      await globalThis.fetch(`${url}/markets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ account: null }),
      });
    }
    // Client sends evicted ETag -> server seamlessly falls back to full 200 (no x-venue-rows-base), client succeeds!
    const afterEvict = await client.markets(null);
    expect(afterEvict.value[0]?.mark).toEqual({ known: true, value: parseAmount('170') });
  });

  // Catches: concurrent separate accounts cross-contaminating ETag or delta bases.
  it('isolates ETags and delta bases strictly across concurrent separate accounts', async () => {
    const t0 = new Date('2026-12-29T04:00:00.000Z');
    const t1 = new Date('2026-12-29T04:00:03.000Z');
    const acctA: UserVenueAccount = { venueId: 'delta-sim', owner: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', subAccount: null };
    const acctB: UserVenueAccount = { venueId: 'delta-sim', owner: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', subAccount: null };
    const listFor = (makerBps: string, mark: string, at: Date) =>
      Object.freeze([
        makeMarketRow({ symbol: 'BTC-PERP', mark, at, makerBps }),
        makeMarketRow({ symbol: 'ETH-PERP', mark: '200', at: t0, makerBps }),
        makeMarketRow({ symbol: 'SOL-PERP', mark: '300', at: t0, makerBps }),
        makeMarketRow({ symbol: 'ARB-PERP', mark: '400', at: t0, makerBps }),
      ]);
    const state = {
      now: t0,
      reportedAt: t0 as Date | null | undefined,
      marketsByAccount: new Map<string, readonly UserVenueMarket[]>([
        [acctA.owner, listFor('0.5', '100', t0)],
        [acctB.owner, listFor('2.0', '100', t0)],
      ]),
      perpPrices: Object.freeze([]),
    };
    const { url, stats } = await startMockServer(state);
    const client = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5_000 });

    const [a0, b0] = await Promise.all([client.markets(acctA), client.markets(acctB)]);
    expect(a0.value[0]?.makerFeeBps).toEqual({ known: true, value: parseAmount('0.5') });
    expect(b0.value[0]?.makerFeeBps).toEqual({ known: true, value: parseAmount('2.0') });

    // Update both accounts and poll concurrently via delta transport.
    state.now = t1;
    state.marketsByAccount.set(acctA.owner, listFor('0.5', '105', t1));
    state.marketsByAccount.set(acctB.owner, listFor('2.0', '105', t1));
    const [a1, b1] = await Promise.all([client.markets(acctA), client.markets(acctB)]);
    expect(stats.delta).toBe(2);
    expect(a1.value[0]?.makerFeeBps).toEqual({ known: true, value: parseAmount('0.5') });
    expect(b1.value[0]?.makerFeeBps).toEqual({ known: true, value: parseAmount('2.0') });
    expect(a1.value[0]?.mark).toEqual({ known: true, value: parseAmount('105') });
    expect(b1.value[0]?.mark).toEqual({ known: true, value: parseAmount('105') });
  });

  // Catches: lost/mismatched delta base, corrupt delta JSON, or out-of-range delta index failing the caller or poisoning cache.
  it('recovers transparently via a single full-body retry when a delta is lost, base-mismatched, or corrupted', async () => {
    const t0 = new Date('2026-12-29T04:00:00.000Z');
    const t1 = new Date('2026-12-29T04:00:03.000Z');
    const state = {
      now: t0,
      reportedAt: t0 as Date | null | undefined,
      marketsByAccount: new Map<string, readonly UserVenueMarket[]>([
        [
          '',
          Object.freeze([
            makeMarketRow({ symbol: 'BTC-PERP', mark: '100', at: t0 }),
            makeMarketRow({ symbol: 'ETH-PERP', mark: '200', at: t0 }),
            makeMarketRow({ symbol: 'SOL-PERP', mark: '300', at: t0 }),
            makeMarketRow({ symbol: 'ARB-PERP', mark: '400', at: t0 }),
          ]),
        ],
      ]),
      perpPrices: Object.freeze([]),
    };
    const { url } = await startMockServer(state);

    let fault: 'none' | 'wrong_base' | 'corrupt_json' | 'bad_index' = 'none';
    let seenRetriesWithoutDelta = 0;
    const client = await HttpUserVenue.connect({
      baseUrl: url,
      timeoutMs: 5_000,
      fetch: async (input, init) => {
        const hdrs = new Headers(init?.headers);
        const res = await globalThis.fetch(input, init);
        if (String(input).endsWith('/markets') && !hdrs.has('x-venue-rows-delta') && fault !== 'none') {
          seenRetriesWithoutDelta += 1;
          fault = 'none';
          return res;
        }
        if (String(input).endsWith('/markets') && res.headers.get('x-venue-rows-base') !== null) {
          if (fault === 'wrong_base') {
            const h = new Headers(res.headers);
            h.set('x-venue-rows-base', '"v-lost-base"');
            return new Response(await res.text(), { status: 200, headers: h });
          }
          if (fault === 'corrupt_json') {
            return new Response('{"asOf":', { status: 200, headers: res.headers });
          }
          if (fault === 'bad_index') {
            return new Response(JSON.stringify({ venueId: 'delta-sim', asOf: t1.toISOString(), patch: [[999, 1, {}]] }), {
              status: 200,
              headers: res.headers,
            });
          }
        }
        return res;
      },
    });

    await client.markets(null);
    for (const [step, mode] of (['wrong_base', 'corrupt_json', 'bad_index'] as const).entries()) {
      const nextAt = new Date(t1.getTime() + step * 3_000);
      state.now = nextAt;
      state.reportedAt = nextAt;
      const expected = String(110 + step);
      state.marketsByAccount.set(
        '',
        Object.freeze([
          makeMarketRow({ symbol: 'BTC-PERP', mark: expected, at: nextAt }),
          makeMarketRow({ symbol: 'ETH-PERP', mark: '200', at: t0 }),
          makeMarketRow({ symbol: 'SOL-PERP', mark: '300', at: t0 }),
          makeMarketRow({ symbol: 'ARB-PERP', mark: '400', at: t0 }),
        ]),
      );
      fault = mode;
      const recovered = await client.markets(null);
      expect(recovered.value[0]?.mark).toEqual({ known: true, value: parseAmount(expected) });
    }
    expect(seenRetriesWithoutDelta).toBe(3);
  });

  it('fails closed in a single request when an unexpected row delta header arrives on non-opted-in calls', async () => {
    const counts = new Map<string, number>();
    const acct: UserVenueAccount = { venueId: 'delta-sim', owner: '0x00000000000000000000000000000000000000aa', subAccount: null };
    const signer: VenueSigner = { role: 'owner', address: acct.owner };
    const intent: VenueIntent = { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: 'TEST-1' };
    const client = await HttpUserVenue.connect({
      baseUrl: 'http://127.0.0.1:1',
      timeoutMs: 5_000,
      fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        counts.set(path, (counts.get(path) ?? 0) + 1);
        if (path === '/venue') {
          return new Response(
            JSON.stringify({
              venue: { id: 'delta-sim', displayName: 'Delta Sim', kind: 'external-dex', proofLevel: 'simulator', practice: true },
              chainId: HL_TESTNET_WALLET_CHAIN_ID,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ asOf: '2026-12-29T04:00:00.000Z', patch: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json', etag: '"v2"', 'x-venue-rows-base': '"v1"' },
        });
      },
    });

    const outcome = await client.submit(
      partial<PreparedVenueAction>({ account: acct, signer, intent }),
      partial<VenueSignature>({ signature: '0x01' }),
    );
    expect(outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect(counts.get('/submit')).toBe(1);

    await expect(client.prepare(acct, signer, intent)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect(counts.get('/prepare')).toBe(1);

    await expect(client.positions(acct)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect(counts.get('/positions')).toBe(1);

    await expect(client.markets(null)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect(counts.get('/markets')).toBe(1);
  });

  it('limits server delta retention and encoding to the four market-list paths with per-path scope separation while keeping 304 for other reads', async () => {
    const t0 = new Date('2026-12-29T04:00:00.000Z');
    const t1 = new Date('2026-12-29T04:00:03.000Z');
    const acct: UserVenueAccount = { venueId: 'delta-sim', owner: '0x00000000000000000000000000000000000000bb', subAccount: null };
    const posRow = (symbol: string, mark: string) =>
      Object.freeze(
        partial<UserVenuePosition>({
          symbol,
          size: parseAmount('1'),
          markPrice: parseAmount(mark),
        }),
      );
    const steadyPos = [posRow('ETH-PERP', '200'), posRow('SOL-PERP', '300'), posRow('ARB-PERP', '400')] as const;
    const state = {
      now: t0,
      reportedAt: t0 as Date | null | undefined,
      marketsByAccount: new Map<string, readonly UserVenueMarket[]>([
        [
          '',
          Object.freeze([
            makeMarketRow({ symbol: 'BTC-PERP', mark: '100', at: t0 }),
            makeMarketRow({ symbol: 'ETH-PERP', mark: '200', at: t0 }),
            makeMarketRow({ symbol: 'SOL-PERP', mark: '300', at: t0 }),
            makeMarketRow({ symbol: 'ARB-PERP', mark: '400', at: t0 }),
          ]),
        ],
      ]),
      perpPrices: Object.freeze([
        makePerpPrice({ symbol: 'BTC-PERP', mark: '100', pricesOf: t0 }),
        makePerpPrice({ symbol: 'ETH-PERP', mark: '200', pricesOf: t0 }),
        makePerpPrice({ symbol: 'SOL-PERP', mark: '300', pricesOf: t0 }),
        makePerpPrice({ symbol: 'ARB-PERP', mark: '400', pricesOf: t0 }),
      ]),
      positions: Object.freeze([posRow('BTC-PERP', '100'), ...steadyPos]),
    };
    const { url } = await startMockServer(state);

    // Non-market-list read (/positions) keeps 304 on unchanged rows, never emits deltas on changed rows.
    const posFirst = await fetch(`${url}/positions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account: acct }),
    });
    expect(posFirst.status).toBe(200);
    const posEtag = posFirst.headers.get('etag');
    expect(posEtag).toBeTruthy();

    const pos304 = await fetch(`${url}/positions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'if-none-match': posEtag ?? '', 'x-venue-rows-delta': '2' },
      body: JSON.stringify({ account: acct }),
    });
    expect(pos304.status).toBe(304);

    state.now = t1;
    state.reportedAt = t1;
    state.positions = Object.freeze([posRow('BTC-PERP', '105'), ...steadyPos]);
    const posChanged = await fetch(`${url}/positions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'if-none-match': posEtag ?? '', 'x-venue-rows-delta': '2' },
      body: JSON.stringify({ account: acct }),
    });
    expect(posChanged.status).toBe(200);
    expect(posChanged.headers.get('x-venue-rows-base')).toBeNull();
    const posBody = decodeVenueWire<AsOf<readonly UserVenuePosition[]>>(await posChanged.json());
    expect(posBody.value[0]?.markPrice).toBe(parseAmount('105'));

    // Per-path scope separation: an ETag retained from /markets must never act as a delta base for /perpetual-prices.
    const marketsRes = await fetch(`${url}/markets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account: null }),
    });
    const marketsEtag = marketsRes.headers.get('etag');
    expect(marketsEtag).toBeTruthy();

    const crossPathRes = await fetch(`${url}/perpetual-prices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'if-none-match': marketsEtag ?? '', 'x-venue-rows-delta': '2' },
      body: '{}',
    });
    expect(crossPathRes.status).toBe(200);
    expect(crossPathRes.headers.get('x-venue-rows-base')).toBeNull();
  });
});
