import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApiClient } from './api';
import { wireRecord } from './record.testkit';
import { gatherer, holdsLong, inCompany, mayWait, readParsedBody, untilBeat } from './together';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const partsOf = (url: string) => new URL(url, 'https://intafaced.test').searchParams.getAll('ask');
const inmsOf = (url: string) => new URL(url, 'https://intafaced.test').searchParams.getAll('inm');

function page(
  door: (url: string) => Response | Promise<Response> = (url) =>
    json({ answers: partsOf(url).map((part) => ({ status: 200, body: { part } })) }),
) {
  const asked: string[] = [];
  let token = 'TEST-1';
  const api = createApiClient({
    token: () => token,
    fetch: async (url, init) => {
      asked.push(`${new Headers(init?.headers).get('authorization')} ${String(url)}`);
      return String(url).startsWith('/api/v1/together') ? door(String(url)) : json({ part: String(url) });
    },
  });
  /** A read that came back by itself, unless somebody waits for it. */
  const read = (path: string, waits = true) => {
    const signal = waits ? inCompany() : new AbortController().signal;
    return api.rest(path, z.object({ part: z.string() }), { signal });
  };
  return { api, read, asked, as: (next: string) => (token = next) };
}

describe('what comes back by itself goes out together', () => {
  // Catches: attaching a new price to a different chart, or keeping the old time after a partial read.
  it('uses the latest chart envelope and refuses a last row without the confirmed history', async () => {
    const barPrefix = 'A'.repeat(43);
    const rows = Array.from({ length: 32 }, (_, i) => ({ closePrice: `${i}.000000000000000001` }));
    const latest = { closePrice: '31.000000000000000002' };
    const seen: string[][] = [];
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gather = gatherer(async (url) => {
      seen.push(new URL(url, 'https://app.test').searchParams.getAll('bars'));
      const count = seen.length;
      if (count === 4) await delayed;
      const chart =
        count === 1 || count === 5
          ? { body: { asOf: 'old', value: rows }, barPrefix: count === 5 ? 'B'.repeat(43) : barPrefix }
          : { candleEnd: { asOf: 'new', value: [latest] }, rowCount: rows.length, barPrefix };
      return json({
        answers: [
          { status: 200, etag: 'current', ...chart },
          { status: 200, body: {} },
        ],
      });
    });
    const read = async (token: string, advance = true) => {
      const first = gather('/api/v1/venue/candles?symbol=BTC-PERP', token, inCompany());
      const other = gather('/api/v1/venue/status', token, inCompany());
      if (advance) await vi.advanceTimersByTimeAsync(35);
      await other;
      return first;
    };
    await read('one');
    const next = await read('one');
    expect(await next?.json()).toEqual({ asOf: 'new', value: [...rows.slice(0, -1), latest] });
    expect(await read('two')).toBeNull();
    expect(seen).toEqual([['0:-'], [`0:${barPrefix}`], ['0:-']]);
    const earlier = read('one', false);
    await vi.advanceTimersByTimeAsync(35);
    expect(seen).toHaveLength(4);
    await read('one');
    release();
    expect(await earlier).toBeNull();
  });

  it('each read gets its own answer out of one question', async () => {
    const { read, asked } = page();
    const all = Promise.all([read('/venue/positions'), read('/venue/balances'), read('/venue/positions')]);
    await vi.runAllTimersAsync();
    expect((await all).map((one) => one.ok && one.data.part)).toEqual([
      '/api/v1/venue/positions',
      '/api/v1/venue/balances',
      '/api/v1/venue/positions',
    ]);
    expect(asked).toHaveLength(1);
  });

  it('a lone initial read and a read of another service go separately without a timer', async () => {
    const { api, read, asked } = page();
    void read('/venue/positions', false);
    const { signal } = new AbortController();
    mayWait(signal);
    void api.plain('notify', '/alerts', z.unknown(), { signal });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.map((one) => one.split(' ').at(-1)).sort()).toEqual(['/api/notify/alerts', '/api/v1/venue/positions']);
  });

  // A position read after an order must start again, even while the previous readers are still waiting.
  it('shares one identical GET within a burst and keeps cancellation, the next read and another sign-in independent', async () => {
    const schema = z.object({ size: z.string() });
    const sent: string[] = [];
    let token = 'TEST-A';
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const api = createApiClient({
      token: () => token,
      fetch: async (url, init) => {
        sent.push(`${new Headers(init?.headers).get('authorization')} ${String(url)}`);
        if (sent.length === 1) return pending;
        if (sent.length === 2) return json({ code: 'TEST.not_yours', message: 'No' }, 403);
        return json({ size: '0.00000001' });
      },
    });
    const read = (signal?: AbortSignal) => api.rest('/venue/positions', schema, signal ? { signal } : {});
    const left = new AbortController();
    const first = read(left.signal);
    const second = read(new AbortController().signal);
    const third = read(new AbortController().signal);
    token = 'TEST-B';
    const other = Promise.all([read(), read()]);
    await vi.advanceTimersByTimeAsync(0);
    left.abort();
    expect(await first).toMatchObject({ ok: false, reason: 'aborted' });
    expect(await other).toMatchObject([
      { ok: false, reason: 'forbidden' },
      { ok: false, reason: 'forbidden' },
    ]);
    token = 'TEST-A';
    const after = read();
    await vi.advanceTimersByTimeAsync(0);
    expect(await after).toEqual({ ok: true, data: { size: '0.00000001' } });
    finish(json({ size: '100000000000000000.12345678' }));
    for (const result of await Promise.all([second, third])) {
      expect(result).toEqual({ ok: true, data: { size: '100000000000000000.12345678' } });
    }
    expect(sent).toEqual([
      'Bearer TEST-A /api/v1/venue/positions',
      'Bearer TEST-B /api/v1/venue/positions',
      'Bearer TEST-A /api/v1/venue/positions',
    ]);
  });

  // Catches: the reads of the person before, waiting for company, that leave with the next person's sign-in.
  it('two sign-ins never share a question', async () => {
    const { read, asked, as } = page();
    void read('/venue/positions');
    void read('/venue/balances');
    as('TEST-2');
    void read('/venue/positions');
    void read('/venue/fills');
    await vi.runAllTimersAsync();
    expect(asked.map((one) => [one.split(' ')[1], partsOf(one.split(' ').at(-1)!).length])).toEqual([
      ['TEST-1', 2],
      ['TEST-2', 2],
    ]);
  });

  it("a refused part is refused alone, and one that wasn't ready is asked for alone", async () => {
    const { read, asked } = page(() => json({ answers: [{ status: 403, body: { code: 'TEST.not_yours', message: 'No' } }, null] }));
    const all = Promise.all([read('/venue/positions'), read('/venue/balances')]);
    await vi.runAllTimersAsync();
    expect(await all).toMatchObject([
      { ok: false, reason: 'forbidden', code: 'TEST.not_yours' },
      { ok: true, data: { part: '/api/v1/venue/balances' } },
    ]);
    expect(asked).toHaveLength(2);
  });

  it('an older service without this door is asked one by one, and a silent one says so for each read', async () => {
    const older = page(() => json({ code: 'NotFound' }, 404));
    const all = Promise.all([older.read('/venue/positions'), older.read('/venue/balances')]);
    await vi.runAllTimersAsync();
    expect((await all).every((one) => one.ok)).toBe(true);
    void older.read('/venue/positions');
    void older.read('/venue/balances');
    await vi.advanceTimersByTimeAsync(0);
    expect(older.asked).toHaveLength(5);

    const silent = page(() => Promise.reject(new TypeError('TEST: away')));
    const none = Promise.all([silent.read('/venue/positions'), silent.read('/venue/balances')]);
    await vi.runAllTimersAsync();
    expect(await none).toMatchObject([
      { ok: false, reason: 'unreachable' },
      { ok: false, reason: 'unreachable' },
    ]);
    expect(silent.asked).toHaveLength(1);
  });

  it('a read of every two seconds stays one of every two seconds, whenever its answer came', () => {
    expect([80, 700, 990].map((answered) => answered + untilBeat(2_000, answered))).toEqual([2_000, 2_000, 2_000]);
    expect(untilBeat(2_000, 1_900)).toBe(2_100);
    expect(untilBeat(150, 80)).toBe(150);
  });

  // Catches: per-part 304 returning stale asOf, mutating cached objects, leaking a previous user's cache after sign-in change, or failing on a cache miss instead of falling back.
  it('reuses cached bodies on 304 with fresh asOf, isolates cache per token, and falls back on cache miss', async () => {
    const restSchema = z.object({ free: z.string(), asOf: z.string() });
    const trpcSchema = z.object({ limit: z.string(), asOf: z.string() });
    const trpcProc = wireRecord('trade', 'dailyLoss.get', 'query', trpcSchema);
    const seenUrls: string[] = [];
    let token = 'USER-A';
    let tick = 1;
    let standaloneCalls = 0;

    const api = createApiClient({
      token: () => token,
      fetch: async (rawUrl) => {
        const url = String(rawUrl);
        seenUrls.push(url);
        if (!url.startsWith('/api/v1/together')) {
          standaloneCalls += 1;
          return json({ free: 'fallback-999', asOf: `2026-12-25T04:00:0${tick}.000Z` });
        }
        const asks = partsOf(url);
        const inms = new Map(
          inmsOf(url).map((entry) => {
            const sep = entry.indexOf(':');
            return [Number(entry.slice(0, sep)), entry.slice(sep + 1)] as const;
          }),
        );
        const now = `2026-12-25T04:00:0${tick}.000Z`;
        const answers = asks.map((part, idx) => {
          if (part.includes('/venue/balances')) {
            if (tick === 2 && inms.get(idx) === 'W/"aaaaaaaaaaaaaaaa"') {
              return { status: 304, etag: 'W/"aaaaaaaaaaaaaaaa"', asOf: now };
            }
            if (tick === 3) {
              // Simulate a server 304 whose tag does not match (or was evicted mid-flight) -> must fall back to standalone fetch.
              return { status: 304, etag: 'W/"ffffffffffffffff"', asOf: now };
            }
            return {
              status: 200,
              etag: token === 'USER-A' ? 'W/"aaaaaaaaaaaaaaaa"' : 'W/"cccccccccccccccc"',
              body: { free: token === 'USER-A' ? '100.00' : '500.00', asOf: now },
            };
          }
          if (tick === 2 && inms.get(idx) === 'W/"bbbbbbbbbbbbbbbb"') {
            return { status: 304, etag: 'W/"bbbbbbbbbbbbbbbb"', asOf: now };
          }
          return {
            status: 200,
            etag: 'W/"bbbbbbbbbbbbbbbb"',
            body: { result: { data: { limit: token === 'USER-A' ? '50' : '99', asOf: now } } },
          };
        });
        return json({ answers });
      },
    });

    // Tick 1 (USER-A): cold cache sends no inm, caches both REST and tRPC bodies.
    const t1 = Promise.all([
      api.rest('/venue/balances', restSchema, { signal: inCompany() }),
      api.call(trpcProc, {}, { signal: inCompany() }),
    ]);
    await vi.runAllTimersAsync();
    const [bal1, loss1] = await t1;
    expect(bal1).toEqual({ ok: true, data: { free: '100.00', asOf: '2026-12-25T04:00:01.000Z' } });
    expect(loss1).toEqual({ ok: true, data: { limit: '50', asOf: '2026-12-25T04:00:01.000Z' } });
    expect(inmsOf(seenUrls[0]!)).toEqual([]);

    // Tick 2 (USER-A): sends both ETags, receives 304 with fresh asOf, never mutates Tick 1 data.
    tick = 2;
    const t2 = Promise.all([
      api.rest('/venue/balances', restSchema, { signal: inCompany() }),
      api.call(trpcProc, {}, { signal: inCompany() }),
    ]);
    await vi.runAllTimersAsync();
    const [bal2, loss2] = await t2;
    expect(inmsOf(seenUrls[1]!)).toEqual(['0:W/"aaaaaaaaaaaaaaaa"', '1:W/"bbbbbbbbbbbbbbbb"']);
    expect(bal2).toEqual({ ok: true, data: { free: '100.00', asOf: '2026-12-25T04:00:02.000Z' } });
    expect(loss2).toEqual({ ok: true, data: { limit: '50', asOf: '2026-12-25T04:00:02.000Z' } });
    expect(bal1.ok && bal1.data.asOf).toBe('2026-12-25T04:00:01.000Z');
    expect(loss1.ok && loss1.data.asOf).toBe('2026-12-25T04:00:01.000Z');

    // Tick 3 (USER-A): mismatched/evicted 304 falls back cleanly to standalone fetch.
    tick = 3;
    const t3 = Promise.all([
      api.rest('/venue/balances', restSchema, { signal: inCompany() }),
      api.call(trpcProc, {}, { signal: inCompany() }),
    ]);
    await vi.runAllTimersAsync();
    const [bal3] = await t3;
    expect(bal3).toEqual({ ok: true, data: { free: 'fallback-999', asOf: '2026-12-25T04:00:03.000Z' } });
    expect(standaloneCalls).toBe(1);

    // Tick 4 (USER-B): auth token switch sends zero ETags from USER-A and never reads USER-A's cache.
    token = 'USER-B';
    tick = 4;
    const t4 = Promise.all([
      api.rest('/venue/balances', restSchema, { signal: inCompany() }),
      api.call(trpcProc, {}, { signal: inCompany() }),
    ]);
    await vi.runAllTimersAsync();
    const [balB, lossB] = await t4;
    const userBUrl = seenUrls.at(-1)!;
    expect(inmsOf(userBUrl)).toEqual([]);
    expect(balB).toEqual({ ok: true, data: { free: '500.00', asOf: '2026-12-25T04:00:04.000Z' } });
    expect(lossB).toEqual({ ok: true, data: { limit: '99', asOf: '2026-12-25T04:00:04.000Z' } });
  });

  // Catches: gathered responses re-stringifying and re-parsing large JSON bodies on every tick instead of using the WeakMap fast path.
  it('passes parsed JSON bodies to api.ts without re-stringifying while keeping Response.json() lazy for direct readers', async () => {
    const bigBody = { part: '/api/v1/venue/balances', rows: Array.from({ length: 50 }, (_, i) => i) };
    const gather = gatherer(async (url) =>
      json({ answers: partsOf(url).map(() => ({ status: 200, etag: 'W/"1111222233334444"', body: bigBody })) }),
    );
    const stringifySpy = vi.spyOn(JSON, 'stringify');
    const p1 = gather('/api/v1/venue/balances', 'T1', inCompany());
    const p2 = gather('/api/v1/venue/positions', 'T1', inCompany());
    await vi.runAllTimersAsync();
    const [r1, r2] = await Promise.all([p1, p2]);
    // Only the mock server's json() called JSON.stringify once; gatherer never stringified bigBody.
    expect(stringifySpy).toHaveBeenCalledTimes(1);
    expect(r1).not.toBeNull();
    expect(readParsedBody(r1!)).toEqual({ ok: true, body: bigBody });
    // A direct caller reading Response.json() still receives the exact JSON lazily.
    expect(await r2!.json()).toEqual(bigBody);
    expect(stringifySpy).toHaveBeenCalledTimes(2);
    stringifySpy.mockRestore();
  });

  // Catches: a 304 missing asOf serving a stale cached timestamp, an unbounded cache, or a revoked resource keeping its old ETag.
  it('refuses a 304 missing asOf, evicts oldest LRU entries, and drops cached ETags after non-200', async () => {
    const seenInm: string[][] = [];
    let phase = 1;
    const gather = gatherer(
      async (url) => {
        seenInm.push(inmsOf(url));
        if (phase === 1) {
          return json({
            answers: [
              { status: 200, etag: 'W/"1111111111111111"', body: { n: 1, asOf: '2026-12-25T04:00:01.000Z' } },
              { status: 200, etag: 'W/"2222222222222222"', body: { n: 2 } },
            ],
          });
        }
        if (phase === 2) {
          // 304 without asOf for a body that had asOf -> must settle null (fallback), never stale timestamp.
          // Second item returns 403 -> must drop cached ETag.
          return json({
            answers: [
              { status: 304, etag: 'W/"1111111111111111"' },
              { status: 403, body: { code: 'TEST.revoked' } },
            ],
          });
        }
        // Phase 3: introduce a third URL to verify LRU cacheMax=2 evicts oldest.
        return json({
          answers: [
            { status: 200, etag: 'W/"3333333333333333"', body: { n: 3 } },
            { status: 200, etag: 'W/"4444444444444444"', body: { n: 4 } },
          ],
        });
      },
      { cacheMax: 2 },
    );

    const p1 = Promise.all([gather('/api/v1/venue/a', 'T1', inCompany()), gather('/api/v1/venue/b', 'T1', inCompany())]);
    await vi.runAllTimersAsync();
    expect((await p1).every((r) => r?.status === 200)).toBe(true);

    phase = 2;
    const p2 = Promise.all([gather('/api/v1/venue/a', 'T1', inCompany()), gather('/api/v1/venue/b', 'T1', inCompany())]);
    await vi.runAllTimersAsync();
    const [r2a, r2b] = await p2;
    expect(seenInm[1]).toEqual(['0:W/"1111111111111111"', '1:W/"2222222222222222"']);
    expect(r2a).toBeNull();
    expect(r2b?.status).toBe(403);

    // Next batch: neither /a (refused 304 evicted its cache entry) nor /b (403 evicted its entry) sends an inm.
    phase = 3;
    const p3 = Promise.all([gather('/api/v1/venue/a', 'T1', inCompany()), gather('/api/v1/venue/b', 'T1', inCompany())]);
    await vi.runAllTimersAsync();
    await p3;
    expect(seenInm[2]).toEqual([]);

    // Under cacheMax=2, caching /c + /d evicts /a + /b, so a subsequent /a + /c sends only /c's ETag.
    const p4 = Promise.all([gather('/api/v1/venue/c', 'T1', inCompany()), gather('/api/v1/venue/d', 'T1', inCompany())]);
    await vi.runAllTimersAsync();
    await p4;
    const p5 = Promise.all([gather('/api/v1/venue/a', 'T1', inCompany()), gather('/api/v1/venue/c', 'T1', inCompany())]);
    await vi.runAllTimersAsync();
    await p5;
    expect(seenInm[4]).toEqual(['1:W/"3333333333333333"']);
  });
});

describe('initial-burst coalescing without mayWait', () => {
  // Catches CSV downloads being retried as JSON, or slow checks holding up the account.
  it('leaves CSV downloads alone and separates agent, rule and history reads from balances and positions', async () => {
    const sent: string[][] = [];
    const gather = gatherer(async (url) => {
      const parts = partsOf(url);
      sent.push(parts);
      return json({ answers: parts.map(() => ({ status: 200, body: {} })) });
    });
    const fast = ['/api/v1/venue/balances', '/api/v1/venue/positions'];
    const heavy = [
      '/api/v1/venue/protection-agent?owner=one',
      '/api/v1/venue/spot-agent',
      '/api/v1/venue/builder-fee-approval',
      '/api/v1/venue/fee-tier',
      '/api/trade/trpc/dailyLoss.get?input=%7B%7D',
      '/api/trade/trpc/coolDown.get',
      '/api/trade/trpc/entryExits.list',
      '/api/trade/trpc/journal.closedTrades?input=%7B%7D',
      '/api/trade/trpc/journal.afterLoss',
    ];
    const reading = Promise.all([...fast, ...heavy].map((url) => gather(url, 'token', undefined)));
    expect(gather('/api/v1/venue/activity?format=csv', 'token', undefined)).toBeUndefined();
    expect(gather('/api/v1/venue/activity?owner=one&format=CSV&limit=10', 'token', inCompany())).toBeUndefined();
    await reading;
    expect(sent).toEqual([fast, heavy]);
  });

  // Catches: what somebody has, 0.1 s away, standing behind a megabyte of markets, and the total behind years of history (seen at every opening, 27 Dec 2026).
  it('lets neither the big lists of the market nor what came in and went out hold up the account', async () => {
    const sent: string[][] = [];
    const gather = gatherer(async (url) => {
      const parts = partsOf(url);
      sent.push(parts);
      return json({ answers: parts.map(() => ({ status: 200, body: {} })) });
    });
    const own = ['/api/v1/venue/account-summary?owner=one', '/api/v1/venue/balances?owner=one', '/api/v1/venue/status'];
    const market = ['/api/v1/venue/markets', '/api/v1/venue/tickers', '/api/v1/venue/market-states'];
    const passage = ['/api/v1/venue/deposits?owner=one', '/api/v1/venue/withdrawals?owner=one'];
    const history = ['/api/v1/venue/fills?owner=one&since=1970-01-01T00%3A00%3A00.000Z', '/api/v1/venue/arrivals?owner=one'];
    await Promise.all([...own, ...market, ...passage, ...history].map((url) => gather(url, 'token', undefined)));
    expect(sent).toEqual([own, market, passage, history]);
  });

  it('groups initial reads made synchronously and after one await without a timer', async () => {
    const trpcDayLines = wireRecord('trade', 'facts.dayLines', 'query', z.object({ part: z.string() }));
    const trpcDailyLoss = wireRecord('trade', 'dailyLoss.get', 'query', z.object({ part: z.string() }));
    const { api, asked } = page((url) =>
      json({
        answers: partsOf(url).map((part) => ({
          status: 200,
          body: part.startsWith('/api/trade/trpc/') ? { result: { data: { part } } } : { part },
        })),
      }),
    );
    const schema = z.object({ part: z.string() });
    // Simulate depth-1 ownRead continuations (after `await Promise.resolve(null)` in venue-api.ts).
    const afterOwnReader = <T>(fn: () => Promise<T>) => Promise.resolve(null).then(fn);

    const results = await Promise.all([
      api.rest('/venue/markets', schema),
      api.rest('/venue/tickers', schema),
      api.rest('/venue/status', schema),
      api.call(trpcDailyLoss, {}),
      afterOwnReader(() => api.rest('/venue/balances', schema, { query: { owner: '0xabc' } })),
      afterOwnReader(() => api.rest('/venue/positions', schema, { query: { owner: '0xabc' } })),
      afterOwnReader(() => api.rest('/venue/account-summary', schema, { query: { owner: '0xabc' } })),
      afterOwnReader(() => api.rest('/venue/orders/open', schema, { query: { owner: '0xabc' } })),
      api.call(trpcDayLines, { every: '30m', compact: true }),
      api.rest('/venue/arrivals', schema, { query: { owner: '0xabc' } }),
      afterOwnReader(() => api.rest('/venue/fills', schema, { query: { owner: '0xabc' } })),
      afterOwnReader(() => api.rest('/venue/funding-payments', schema, { query: { owner: '0xabc' } })),
      afterOwnReader(() => api.rest('/venue/account-history', schema, { query: { owner: '0xabc', range: '30d' } })),
      afterOwnReader(() => api.rest('/venue/orders/history', schema, { query: { owner: '0xabc' } })),
    ]);

    expect(results.every((r) => r.ok)).toBe(true);
    const sent = asked.map((request) => request.split(' ').at(-1)!);
    expect(sent).toHaveLength(3);
    expect(sent.every((u) => u.startsWith('/api/v1/together?'))).toBe(true);
    const byLane = sent.map((u) => partsOf(u));
    const fastBatch = byLane.find((asks) => asks.some((a) => a.includes('/venue/balances')))!;
    const heavyBatch = byLane.find((asks) => asks.some((a) => a.includes('/venue/fills')))!;
    expect(byLane).toContainEqual(['/api/v1/venue/markets', '/api/v1/venue/tickers']);
    expect(fastBatch).toEqual([
      '/api/v1/venue/status',
      '/api/v1/venue/balances?owner=0xabc',
      '/api/v1/venue/positions?owner=0xabc',
      '/api/v1/venue/account-summary?owner=0xabc',
      '/api/v1/venue/orders/open?owner=0xabc',
    ]);
    expect(heavyBatch).toEqual([
      '/api/trade/trpc/dailyLoss.get?input=%7B%7D',
      '/api/trade/trpc/facts.dayLines?input=%7B%22every%22%3A%2230m%22%2C%22compact%22%3Atrue%7D',
      '/api/v1/venue/arrivals?owner=0xabc',
      '/api/v1/venue/fills?owner=0xabc',
      '/api/v1/venue/funding-payments?owner=0xabc',
      '/api/v1/venue/account-history?owner=0xabc&range=30d',
      '/api/v1/venue/orders/history?owner=0xabc',
    ]);
  });

  // A nested filter containing another ask or a plus must still be exactly one read, with its own validator.
  it('shortens paths and validators without changing nested inputs or separating a tag from its read', async () => {
    const paths = ['/api/v1/venue/positions?owner=a+b&ask=b%2Fc%3Ad%3F%3D', '/api/trade/trpc/accountCopy.get?input=%7B%22n%22%3A1%7D'];
    const tags = ['W/"1111111111111111"', 'W/"2222222222222222"'];
    const urls: string[] = [];
    const gather = gatherer(async (url) => {
      urls.push(url);
      return json({ answers: tags.map((etag) => ({ status: 200, etag, body: { ok: true } })) });
    });
    const read = () => Promise.all(paths.map((path) => gather(path, 'TEST', undefined)));
    await read();
    await read();
    const sent = urls[1]!;
    expect(partsOf(sent)).toEqual(paths);
    expect(inmsOf(sent)).toEqual(tags.map((tag, i) => `${i}:${tag}`));
    expect(sent).toContain('ask=/api/v1/venue/positions?owner=a%2Bb%26ask=b%252Fc%253Ad%253F%253D');
    expect(sent).toContain('&ask=/api/trade/trpc/accountCopy.get?input=%257B%2522n%2522%253A1%257D');
    expect(sent).toContain('inm=0:W/%22');
  });

  // Catches: initial batched reads failing to warm the per-part ETag cache, causing the first 2s poll to re-download full 200 payloads.
  it('sends the initial ETags on the first poll and reuses unchanged answers on 304', async () => {
    const schema = z.object({ value: z.string(), asOf: z.string() });
    const seenUrls: string[] = [];
    let tick = 1;
    const tags: Record<string, string> = {
      '/api/v1/venue/balances': 'W/"1111111111111111"',
      '/api/v1/venue/positions': 'W/"2222222222222222"',
      '/api/v1/venue/fills': 'W/"3333333333333333"',
      '/api/v1/venue/funding-payments': 'W/"4444444444444444"',
    };
    const api = createApiClient({
      token: () => 'TOK-ETAG',
      fetch: async (rawUrl) => {
        const url = String(rawUrl);
        seenUrls.push(url);
        const asks = partsOf(url);
        const inms = new Map(
          inmsOf(url).map((entry) => {
            const sep = entry.indexOf(':');
            return [Number(entry.slice(0, sep)), entry.slice(sep + 1)] as const;
          }),
        );
        const now = `2026-12-25T05:00:0${tick}.000Z`;
        return json({
          answers: asks.map((part, idx) => {
            const tag = tags[part]!;
            if (inms.get(idx) === tag) return { status: 304, etag: tag, asOf: now };
            return { status: 200, etag: tag, body: { value: `payload:${part}`, asOf: now } };
          }),
        });
      },
    });

    // Initial mount burst (no mayWait): 2 requests (fast + heavy), zero inm tags.
    const initial = await Promise.all([
      api.rest('/venue/balances', schema),
      api.rest('/venue/positions', schema),
      api.rest('/venue/fills', schema),
      api.rest('/venue/funding-payments', schema),
    ]);
    expect(seenUrls).toHaveLength(2);
    expect(inmsOf(seenUrls[0]!)).toEqual([]);
    expect(inmsOf(seenUrls[1]!)).toEqual([]);
    expect(initial.map((r) => (r.ok ? r.data.asOf : null))).toEqual([
      '2026-12-25T05:00:01.000Z',
      '2026-12-25T05:00:01.000Z',
      '2026-12-25T05:00:01.000Z',
      '2026-12-25T05:00:01.000Z',
    ]);

    // The first poll combines both lanes and revalidates all four unchanged reads.
    tick = 2;
    const poll = Promise.all([
      api.rest('/venue/balances', schema, { signal: inCompany() }),
      api.rest('/venue/positions', schema, { signal: inCompany() }),
      api.rest('/venue/fills', schema, { signal: inCompany() }),
      api.rest('/venue/funding-payments', schema, { signal: inCompany() }),
    ]);
    await vi.runAllTimersAsync();
    const polled = await poll;
    expect(seenUrls).toHaveLength(3);
    expect(inmsOf(seenUrls[2]!)).toEqual([
      '0:W/"1111111111111111"',
      '1:W/"2222222222222222"',
      '2:W/"3333333333333333"',
      '3:W/"4444444444444444"',
    ]);
    expect(polled).toEqual([
      { ok: true, data: { value: 'payload:/api/v1/venue/balances', asOf: '2026-12-25T05:00:02.000Z' } },
      { ok: true, data: { value: 'payload:/api/v1/venue/positions', asOf: '2026-12-25T05:00:02.000Z' } },
      { ok: true, data: { value: 'payload:/api/v1/venue/fills', asOf: '2026-12-25T05:00:02.000Z' } },
      { ok: true, data: { value: 'payload:/api/v1/venue/funding-payments', asOf: '2026-12-25T05:00:02.000Z' } },
    ]);
  });

  // Catches: duplicate concurrent reads sending redundant ask= entries, or one caller's AbortSignal cancelling sibling callers.
  it('deduplicates concurrent URLs and isolates pre-aborted, mid-burst, and in-flight AbortSignals', async () => {
    const schema = z.object({ part: z.string() });
    const seen: string[] = [];
    const api = createApiClient({
      token: () => 'TOK-ABORT',
      fetch: async (rawUrl) => {
        const url = String(rawUrl);
        seen.push(url);
        if (url.startsWith('/api/v1/together')) {
          return json({ answers: partsOf(url).map((part) => ({ status: 200, body: { part } })) });
        }
        return json({ part: url });
      },
    });

    // 1) Pre-aborted signal returns aborted immediately without entering the batch; duplicate URLs collapse to 1 ask=.
    const pre = new AbortController();
    pre.abort();
    const cDrop = new AbortController();
    const cKeep = new AbortController();
    const pPre = api.rest('/venue/status', schema, { signal: pre.signal });
    const pDrop = api.rest('/venue/leverage', schema, { signal: cDrop.signal });
    const pDup1 = api.rest('/venue/balances', schema, { signal: cKeep.signal });
    const pDup2 = api.rest('/venue/balances', schema);
    const pPos = api.rest('/venue/positions', schema);
    // Aborted before dispatch, so this part is omitted.
    cDrop.abort();

    const [rPre, rDrop, rDup1, rDup2, rPos] = await Promise.all([pPre, pDrop, pDup1, pDup2, pPos]);
    expect(rPre).toMatchObject({ ok: false, reason: 'aborted' });
    expect(rDrop).toMatchObject({ ok: false, reason: 'aborted' });
    expect([rDup1, rDup2, rPos]).toEqual([
      { ok: true, data: { part: '/api/v1/venue/balances' } },
      { ok: true, data: { part: '/api/v1/venue/balances' } },
      { ok: true, data: { part: '/api/v1/venue/positions' } },
    ]);
    expect(seen).toHaveLength(1);
    expect(partsOf(seen[0]!)).toEqual(['/api/v1/venue/balances', '/api/v1/venue/positions']);

    // 2) In-flight abort: aborting 1 of 2 callers keeps the shared request alive; aborting ALL aborts the shared fetch.
    let release!: (res: Response) => void;
    let sharedSignal: AbortSignal | undefined;
    const inflightApi = createApiClient({
      token: () => 'TOK-INFLIGHT',
      fetch: (_rawUrl, init) => {
        sharedSignal = init?.signal ?? undefined;
        return new Promise<Response>((resolve, reject) => {
          release = resolve;
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true });
        });
      },
    });
    const a1 = new AbortController();
    const a2 = new AbortController();
    const f1 = inflightApi.rest('/venue/balances', schema, { signal: a1.signal });
    const f2 = inflightApi.rest('/venue/positions', schema, { signal: a2.signal });
    await Promise.resolve();
    await Promise.resolve();
    a1.abort(new Error('left'));
    expect(await f1).toMatchObject({ ok: false, reason: 'aborted' });
    expect(sharedSignal?.aborted).toBe(false);
    release(
      json({
        answers: [
          { status: 200, body: { part: 'bal' } },
          { status: 200, body: { part: 'pos' } },
        ],
      }),
    );
    expect(await f2).toEqual({ ok: true, data: { part: 'pos' } });

    const b1 = new AbortController();
    const b2 = new AbortController();
    const g1 = inflightApi.rest('/venue/balances', schema, { signal: b1.signal });
    const g2 = inflightApi.rest('/venue/positions', schema, { signal: b2.signal });
    await Promise.resolve();
    await Promise.resolve();
    b1.abort();
    expect(sharedSignal?.aborted).toBe(false);
    b2.abort();
    expect(sharedSignal?.aborted).toBe(true);
    expect(await Promise.all([g1, g2])).toMatchObject([
      { ok: false, reason: 'aborted' },
      { ok: false, reason: 'aborted' },
    ]);
  });

  // Catches: writes, unauthenticated reads, keepalive, streams, files, or non-svc-trade routes being sent to /api/v1/together
  // (or an ineligible route triggering 400 and poisoning apartUntil).
  it('never batches writes, unauthenticated reads, keepalive, non-svc-trade URLs, streams, or files, and falls back on 404', async () => {
    const schema = z.object({ ok: z.boolean() });
    const seen: Array<{ method?: string; url: string }> = [];
    let token: string | undefined = 'TOK-GUARD';
    const api = createApiClient({
      token: () => token,
      fetch: async (rawUrl, init) => {
        const url = String(rawUrl);
        seen.push({ method: init?.method, url });
        if (url.startsWith('/api/v1/together')) {
          return json({ answers: partsOf(url).map(() => ({ status: 200, body: { ok: true } })) });
        }
        return json({ ok: true });
      },
    });

    await Promise.all([
      api.rest('/venue/prepare', schema, { method: 'POST', body: {} }),
      api.rest('/venue/submit', schema, { method: 'POST', body: {} }),
      api.rest('/venue/spot-orders/1', schema, { method: 'PATCH', body: {} }),
      api.rest('/venue/spot-orders/1', schema, { method: 'DELETE' }),
      api.rest('/venue/public-book/stream', schema),
      api.rest('/venue/statements/stmt-1/file', schema),
      api.rest('/venue/balances', schema, { keepalive: true }),
      api.plain('notify', '/alerts', schema),
      api.plain('notify', '/inbox', schema),
    ]);
    expect(seen.every((s) => !s.url.startsWith('/api/v1/together'))).toBe(true);
    expect(seen).toHaveLength(9);

    // Unauthenticated reads never use /api/v1/together.
    token = undefined;
    await Promise.all([api.rest('/venue/markets', schema), api.rest('/venue/tickers', schema)]);
    expect(seen.slice(-2).map((s) => s.url)).toEqual(['/api/v1/venue/markets', '/api/v1/venue/tickers']);

    // 404 from /api/v1/together falls back cleanly to solo fetches and trips apartUntil.
    const fallbackSeen: string[] = [];
    const olderApi = createApiClient({
      token: () => 'TOK-OLD',
      fetch: async (rawUrl) => {
        const url = String(rawUrl);
        fallbackSeen.push(url);
        if (url.startsWith('/api/v1/together')) return json({ code: 'NotFound' }, 404);
        return json({ ok: true });
      },
    });
    const res = await Promise.all([olderApi.rest('/venue/balances', schema), olderApi.rest('/venue/positions', schema)]);
    expect(res.every((r) => r.ok)).toBe(true);
    expect(fallbackSeen).toEqual([
      '/api/v1/together?ask=/api/v1/venue/balances&ask=/api/v1/venue/positions',
      '/api/v1/venue/balances',
      '/api/v1/venue/positions',
    ]);
    // Subsequent burst while apartUntil is active goes straight to solo without hitting /api/v1/together.
    await Promise.all([olderApi.rest('/venue/balances', schema), olderApi.rest('/venue/positions', schema)]);
    expect(fallbackSeen.slice(3)).toEqual(['/api/v1/venue/balances', '/api/v1/venue/positions']);
  });

  it('batches Home’s reads in four requests and the desk’s in two, and revalidates unchanged Home reads on the first poll', async () => {
    const schema = z.object({ ok: z.boolean() });
    const trpcDayLines = wireRecord('trade', 'facts.dayLines', 'query', schema);
    const trpcMarketDays = wireRecord('trade', 'facts.marketDays', 'query', schema);
    const trpcDailyLoss = wireRecord('trade', 'dailyLoss.get', 'query', schema);
    const trpcCoolDown = wireRecord('trade', 'coolDown.get', 'query', schema);
    const trpcEntryExits = wireRecord('trade', 'entryExits.list', 'query', schema);
    const owner = '0x00000000000000000000000000000000000000aa';
    const afterOwnReader = <T>(fn: () => Promise<T>) => Promise.resolve(null).then(fn);

    const tags = new Map<string, string>();
    const { api, asked } = page((url) => {
      const sent = inmsOf(url);
      return json({
        answers: partsOf(url).map((part, index) => {
          const etag = tags.get(part) ?? 'W/"' + tags.size.toString(16).padStart(16, '0') + '"';
          tags.set(part, etag);
          if (sent.includes(index + ':' + etag)) return { status: 304, etag };
          const data = { ok: true };
          return { status: 200, etag, body: part.startsWith('/api/trade/trpc/') ? { result: { data } } : data };
        }),
      });
    });
    const warmResults = await Promise.all([
      api.rest('/venue/markets', schema),
      api.rest('/venue/status', schema),
      api.rest('/venue/market-states', schema),
      api.rest('/venue/tickers', schema),
      api.rest('/venue/vault-holdings', schema, { query: { owner } }),
      api.rest('/venue/withdrawal-terms', schema, { query: { owner, asset: 'USDC' } }),
      api.rest('/venue/protections', schema, { query: { owner } }),
      api.call(trpcDailyLoss, { owner }),
      api.call(trpcCoolDown, { owner }),
      afterOwnReader(() => api.rest('/venue/balances', schema, { query: { owner } })),
      afterOwnReader(() => api.rest('/venue/positions', schema, { query: { owner } })),
      afterOwnReader(() => api.rest('/venue/orders/open', schema, { query: { owner } })),
      afterOwnReader(() => api.rest('/venue/account-summary', schema, { query: { owner } })),
      afterOwnReader(() => api.rest('/venue/fee-tier', schema, { query: { owner } })),
      api.call(trpcDayLines, { every: '30m', compact: true }),
      api.call(trpcMarketDays, { compact: true }),
      api.rest('/venue/arrivals', schema, { query: { owner } }),
      api.rest('/venue/withdrawals', schema, { query: { owner } }),
      api.rest('/venue/deposits', schema, { query: { owner } }),
      afterOwnReader(() => api.rest('/venue/fills', schema, { query: { owner } })),
      afterOwnReader(() => api.rest('/venue/funding-payments', schema, { query: { owner } })),
      afterOwnReader(() => api.rest('/venue/account-history', schema, { query: { owner, range: '1d' } })),
      afterOwnReader(() => api.rest('/venue/account-history', schema, { query: { owner, range: '30d' } })),
      afterOwnReader(() => api.rest('/venue/orders/history', schema, { query: { owner, limit: '100' } })),
    ]);
    expect(warmResults.every((r) => r.ok)).toBe(true);
    // the account, the lists of the market, what came in and went out, and history: 24 reads
    expect(asked).toHaveLength(4);
    expect(tags.size).toBe(24);

    const homePoll = Promise.all([
      api.rest('/venue/balances', schema, { query: { owner }, signal: inCompany() }),
      api.rest('/venue/positions', schema, { query: { owner }, signal: inCompany() }),
      api.rest('/venue/orders/open', schema, { query: { owner }, signal: inCompany() }),
      api.rest('/venue/account-summary', schema, { query: { owner }, signal: inCompany() }),
      api.rest('/venue/fills', schema, { query: { owner }, signal: inCompany() }),
      api.rest('/venue/markets', schema, { signal: inCompany() }),
    ]);
    await vi.runAllTimersAsync();
    expect((await homePoll).every((r) => r.ok)).toBe(true);
    expect(asked).toHaveLength(5);
    expect(inmsOf(asked[4]!.split(' ').at(-1)!)).toHaveLength(6);

    tags.clear();
    const deskResults = await Promise.all([
      api.rest('/venue/best-prices', schema, { query: { symbol: 'BTC-PERP' } }),
      api.rest('/venue/builder-fee-approval', schema, { query: { owner } }),
      api.rest('/venue/protection-agent', schema, { query: { owner } }),
      api.rest('/venue/spot-orders', schema, { query: { owner } }),
      api.rest('/venue/spot-agent', schema, { query: { owner } }),
      api.rest('/venue/session', schema, { query: { owner } }),
      api.call(trpcEntryExits, { owner }),
      afterOwnReader(() => api.rest('/venue/leverage', schema, { query: { owner, symbol: 'BTC-PERP' } })),
      afterOwnReader(() => api.rest('/venue/isolated-margin', schema, { query: { owner, symbol: 'BTC-PERP' } })),
      afterOwnReader(() => api.rest('/venue/account-mode', schema, { query: { owner } })),
      api.rest('/venue/book', schema, { query: { symbol: 'BTC-PERP', depth: '20' } }),
      api.rest('/venue/trades', schema, { query: { symbol: 'BTC-PERP', limit: '60' } }),
      api.rest('/venue/candles', schema, { query: { symbol: 'BTC-PERP', interval: '15m', limit: '240' } }),
      api.rest('/venue/candles', schema, { query: { symbol: 'BTC-PERP', interval: '1h', limit: '240' } }),
      api.rest('/venue/candles', schema, { query: { symbol: 'BTC-PERP', interval: '4h', limit: '240' } }),
      api.rest('/venue/candles', schema, { query: { symbol: 'BTC-PERP', interval: '1d', limit: '240' } }),
      afterOwnReader(() => api.rest('/venue/fills', schema, { query: { owner } })),
      afterOwnReader(() => api.rest('/venue/orders/history', schema, { query: { owner, limit: '100' } })),
    ]);
    expect(deskResults.every((r) => r.ok)).toBe(true);
    expect(asked).toHaveLength(7);
    expect(tags.size).toBe(18);
  });
});

describe('a page that opens with its total first', () => {
  // Catches: what an order needs, or the total itself, held up with the long lists, and a list that is never asked for.
  it('keeps only the long lists back, and then asks for them in one question', async () => {
    const sent: string[][] = [];
    const gather = gatherer(async (url) => {
      sent.push(partsOf(url));
      return json({ answers: partsOf(url).map(() => ({ status: 200, body: {} })) });
    });
    let over!: () => void;
    holdsLong(new Promise((go) => (over = go)));
    const quick = ['/api/v1/venue/positions', '/api/v1/venue/balances'],
      checks = ['/api/v1/venue/protection-agent', '/api/trade/trpc/dailyLoss.get'],
      long = ['/api/v1/venue/fills', '/api/trade/trpc/facts.dayLines'];
    const all = [...quick, ...checks, ...long].map((url) => gather(url, 'token', undefined));
    await Promise.all(all.slice(0, 4));
    expect(sent).toEqual([quick, checks]);
    const late = gather('/api/v1/venue/account-history', 'token', undefined);
    over();
    await Promise.all([...all, late]);
    expect(sent.slice(2)).toEqual([[...long, '/api/v1/venue/account-history']]);
    await Promise.all(['/api/v1/venue/arrivals', '/api/v1/venue/departures'].map((url) => gather(url, 'token', undefined)));
    expect(sent).toHaveLength(4);
  });
});
