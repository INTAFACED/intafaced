import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApiClient } from './api';
import { wireRecord } from './record.testkit';
import { gatherer, inCompany, mayWait, readParsedBody, untilBeat } from './together';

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

  it('what somebody waits for goes alone and at once, and so does a read of another service', async () => {
    const { api, read, asked } = page();
    void read('/venue/positions', false);
    const { signal } = new AbortController();
    mayWait(signal);
    void api.plain('notify', '/alerts', z.unknown(), { signal });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.map((one) => one.split(' ').at(-1))).toEqual(['/api/v1/venue/positions', '/api/notify/alerts']);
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
