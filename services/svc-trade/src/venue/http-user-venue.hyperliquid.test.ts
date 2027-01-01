import type http from 'node:http';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { loadOrderRecording, RECORDED_ORDER_NOW_MS, replayRecording, startHyperliquidVenueServer } from '@intafaced/venue-hyperliquid';
import {
  encodeVenueWire,
  isLastingWire,
  readVenueAnswer,
  venueWireText,
  type AsOf,
  type UserVenueMarket,
} from '@intafaced/venue-contracts';
import { HttpUserVenue, readCircleRoute } from './http-user-venue.js';
import { inOrderLane, inWatchLane } from './venue-lane.js';

let server: http.Server | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

describe('the Hyperliquid test network behind the HTTP venue protocol (hl-recorded)', () => {
  // Catches: a list of markets read out once and then shown with an old price or an old time; no other test reads it twice over HTTP.
  it('a list of markets that has not moved is read out once and carries its own time, and a moved mark shows at once', async () => {
    const replay = replayRecording(loadOrderRecording());
    let now = RECORDED_ORDER_NOW_MS;
    let moved = false;
    const started = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      clock: () => new Date(now),
      fetch: async (url, init) => {
        const answer = await replay(url, init);
        if (!moved || !init.body.includes('"metaAndAssetCtxs"')) return answer;
        const text = (await answer.text()).replace(/"markPx":"\d/g, '"markPx":"9');
        return { ...answer, text: async () => text };
      },
    });
    server = started.server;
    const venue = await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 });
    const btcMark = async () => {
      const mark = (await venue.markets(null)).value.find((m) => m.symbol === 'BTC-PERP')?.mark;
      return mark?.known ? formatAmount(mark.value) : null;
    };
    const before = await btcMark();
    const first = await venue.markets(null);
    now += 1_000;
    const second = await venue.markets(null);
    expect(second.value).toBe(first.value);
    expect(second.asOf).toEqual(new Date(now));
    moved = true;
    expect(before).toMatch(/^[1-8]/);
    expect(await btcMark()).toBe(before?.replace(/^\d/, '9'));
  });

  // Catches: an old price of the way in over Circle kept for good, half a route passed on, or the route under the name of a plain transfer, whose money would be lost.
  it('hands on the way in over Circle under its own name, whole and with a price of the last minute', async () => {
    let fee = 200_000;
    const started = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      fetch: replayRecording(loadOrderRecording()),
      clock: () => new Date(Date.now()),
      circleDeposits: true,
      fetchCircle: async () => ({
        ok: fee > 0,
        status: 200,
        text: async () => JSON.stringify([{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { high: fee } }]),
      }),
    });
    server = started.server;
    const venue = await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 });
    const first = await venue.circleDeposit();
    expect(first).toMatchObject({ minimum: '1.2', circle: { fee: '0.2', domain: 19, tokenName: 'USD Coin' } });
    expect(venue.depositRoute?.address).not.toBe(first?.address);
    const at = Date.now();
    const clock = vi.spyOn(Date, 'now');
    fee = 300_000;
    clock.mockReturnValue(at + 30_000);
    expect((await venue.circleDeposit())?.circle.fee).toBe('0.2');
    clock.mockReturnValue(at + 130_000);
    expect((await venue.circleDeposit())?.circle.fee).toBe('0.3');
    expect(readCircleRoute({ ...first, circle: { ...first?.circle, forwarder: '' } })).toBeNull();
  });

  // Catches: HttpUserVenue failing to negotiate ETag / 304 end-to-end with the Hyperliquid server or losing lastingWire reuse.
  it('negotiates If-None-Match / 304 Not Modified end-to-end over HTTP and preserves the exact lastingWire reference', async () => {
    const replay = replayRecording(loadOrderRecording());
    let now = RECORDED_ORDER_NOW_MS;
    let moved = false;
    const started = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      clock: () => new Date(now),
      fetch: async (url, init) => {
        const answer = await replay(url, init);
        if (!moved || !init.body.includes('"metaAndAssetCtxs"')) return answer;
        const text = (await answer.text()).replace(/"markPx":"\d/g, '"markPx":"9');
        return { ...answer, text: async () => text };
      },
    });
    server = started.server;

    const observed: Array<{ path: string; ifNoneMatch: string | null; status: number }> = [];
    const spyingFetch: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const headers = new Headers(init?.headers);
      const res = await globalThis.fetch(input, init);
      if (path === '/markets') observed.push({ path, ifNoneMatch: headers.get('if-none-match'), status: res.status });
      return res;
    };
    const venue = await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000, fetch: spyingFetch });

    const first = await venue.markets(null);
    now += 2_000;
    const second = await venue.markets(null);
    expect(second.value).toBe(first.value);
    expect(isLastingWire(second.value)).toBe(true);
    expect(second.asOf).toEqual(new Date(now));
    expect(second.reportedAt).toBeNull();
    expect(venueWireText(second)).toBe(JSON.stringify(encodeVenueWire(second)));

    moved = true;
    now += 2_000;
    const third = await venue.markets(null);
    expect(third.value).not.toBe(first.value);
    expect(third.asOf).toEqual(new Date(now));

    expect(observed).toHaveLength(3);
    expect(observed[0]).toMatchObject({ path: '/markets', ifNoneMatch: null, status: 200 });
    expect(observed[1]!.ifNoneMatch).toMatch(/^"v\d+"$/);
    expect(observed[1]!.status).toBe(304);
    expect(observed[2]!.ifNoneMatch).toBe(observed[1]!.ifNoneMatch);
    expect(observed[2]!.status).toBe(200);
  });
});

describe('the long lists of accounts', () => {
  const fillsOf = (owner: string) =>
    Array.from({ length: 600 }, (_, i) => ({
      fillId: `${owner}-${i}`,
      venueClientOrderId: null,
      symbol: 'BTC-PERP',
      side: 'buy',
      price: '60000.5',
      amount: '0.1',
      realisedPnl: '4.9',
      ...(i === 7 ? { settledPnl: '5' } : {}),
      filledAt: new Date(i * 1_000).toISOString(),
    }));

  // Catches: one person's trades shown to another who asks right after, a list kept with an old time, and a booked result lost on the way.
  it('are read out once for each account, and nobody gets the list of another', async () => {
    let now = 0;
    const said = vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/venue')
        return Response.json({ venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1, deposit: null });
      const { account } = JSON.parse(String(init?.body)) as { account: { owner: string } };
      const at = new Date((now += 1_000)).toISOString();
      return Response.json({ venueId: 'practice', value: fillsOf(account.owner), asOf: at, reportedAt: at });
    });
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 1_000, fetch: said });
    const read = (owner: string) => venue.fills({ venueId: 'practice', owner, subAccount: null }, new Date(0), true);
    const [mine, theirs, again] = [await read('0x01'), await read('0x02'), await read('0x01')];
    expect(new Set(mine.value.map((f) => f.fillId.split('-')[0]))).toEqual(new Set(['0x01']));
    expect(new Set(theirs.value.map((f) => f.fillId.split('-')[0]))).toEqual(new Set(['0x02']));
    expect(again.value).toBe(mine.value);
    expect(again.value.slice(6, 8).map((f) => f.realisedPnl && formatAmount(f.realisedPnl))).toEqual(['4.9', '5']);
    expect(again.asOf).toEqual(new Date(3_000));
    expect(venueWireText(theirs)).toBe(JSON.stringify(encodeVenueWire(theirs)));
  });

  const practiceFills = async (body: () => string) => {
    const venue = await HttpUserVenue.connect({
      baseUrl: 'http://test.invalid',
      timeoutMs: 1_000,
      fetch: async (url) =>
        new URL(String(url)).pathname === '/venue'
          ? Response.json({
              venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator', practice: true },
              chainId: 1,
              deposit: null,
            })
          : new Response(body()),
    });
    return (past = true, since = 0) => venue.fills({ venueId: 'practice', owner: '0x01', subAccount: null }, new Date(since), past);
  };

  // Catches: an old amount or time carried into a changed account, or a trade counted twice when a page repeats a fill.
  it('keeps the unchanged part of a practice history across trades, including settled results, while reading the new times', async () => {
    const rows = fillsOf('mine');
    const next = { ...rows[0]!, fillId: 'tail],"asOf":"', amount: '0.000000000000000001', filledAt: new Date(600_000).toISOString() };
    const body = { venueId: 'practice', account: '1', value: rows, asOf: new Date(1_000), reportedAt: new Date(500) };
    const read = await practiceFills(() => JSON.stringify(body));
    const before = await read();
    rows.push(next, next);
    body.asOf = new Date(2_000);
    body.reportedAt = new Date(1_500);
    const after = await read();
    expect(after.value[0]).toBe(before.value[0]);
    expect(after.value[7]?.realisedPnl).toBe(before.value[7]?.settledPnl);
    expect(after).toMatchObject({ account: '1', asOf: body.asOf, reportedAt: body.reportedAt });
    expect(after.value).toHaveLength(601);
    expect(after.value.at(-1)?.amount).toBe(1n);
    expect((await read()).value).toBe(after.value);
    rows.push({ ...next, fillId: 'next' });
    expect((await read()).value.at(-2)).toBe(after.value.at(-1));
    rows[0] = { ...rows[0]!, amount: '9' };
    rows.push({ ...next, fillId: 'later' });
    const changed = await read();
    expect(formatAmount(changed.value[0]!.amount)).toBe('9');
    expect(formatAmount(before.value[0]!.amount)).toBe('0.1');
    body.account = '2';
    rows.push({ ...next, fillId: 'replaced' });
    const replaced = await read();
    expect(replaced.account).toBe('2');
    expect(replaced.value[0]).not.toBe(changed.value[0]);
    rows.push({ ...next, fillId: 'past' });
    expect((await read(false)).value[0]).not.toBe(replaced.value[0]);
    rows.splice(0, 20);
    expect((await read(true, 20_000)).value[0]?.fillId).toBe('mine-20');
  });

  // Catches: invalid appended amounts slipping past the wire reader, or metadata being mistaken for more fills.
  it('checks appended amounts and falls back to the full reader if the new text changes the envelope', async () => {
    const rows = fillsOf('mine');
    const body = { venueId: 'practice', account: '1', value: rows, asOf: new Date(1_000), reportedAt: null };
    let text = JSON.stringify(body);
    const read = await practiceFills(() => text);
    const before = await read();
    const prefix = text.slice(0, text.lastIndexOf('],"asOf":'));
    const times = text.slice(prefix.length);
    const added = { ...rows[0]!, fillId: 'new' };
    text = prefix + ',' + JSON.stringify({ ...added, amount: 2 }) + times;
    await expect(read()).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    text = prefix + ',' + times;
    await expect(read()).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    text = prefix + ',' + JSON.stringify(added) + '],"account":"2","value":[' + JSON.stringify(added) + times;
    const replacement = await read();
    expect(replacement.account).toBe('2');
    expect(replacement.value.map((x) => x.fillId)).toEqual(['new']);
    expect(before.value).toHaveLength(600);
  });

  // Catches: an appended page silently ending history, or its boundary fill counted a second time.
  it('still asks for the following page when a longer practice reply says there is more', async () => {
    const rows = fillsOf('mine');
    const body = { venueId: 'practice', account: '1', value: rows, asOf: new Date(), reportedAt: null };
    const next = { ...rows[0]!, fillId: 'new', filledAt: new Date(600_000).toISOString() };
    const pages = [
      JSON.stringify(body),
      JSON.stringify({ ...body, value: [...rows, next], more: true }),
      JSON.stringify({ ...body, value: [next, { ...next, fillId: 'last' }] }),
    ];
    const read = await practiceFills(() => pages.shift()!);
    expect((await read()).value).toHaveLength(600);
    const fills = (await read()).value;
    expect(fills).toHaveLength(602);
    expect(fills.at(-1)?.fillId).toBe('last');
    expect(pages).toHaveLength(0);
  });

  // Catches: small market-wide lists skipping sameList() because of LONG_LIST, forcing JSON.parse + decodeVenueWire on every read, or keeping stale prices after a change.
  it('reuses decoded /perpetual-prices, /spot-now, and /spot-days lists below LONG_LIST while updating asOf and reflecting changes at once', async () => {
    let now = 0;
    let moved = false;
    const said = vi.fn(async (url: Parameters<typeof fetch>[0]) => {
      const path = new URL(String(url)).pathname;
      if (path === '/venue')
        return Response.json({ venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1, deposit: null });
      const at = new Date((now += 1_000)).toISOString();
      if (path === '/perpetual-prices') {
        return Response.json({
          venueId: 'practice',
          value: [{ symbol: 'BTC-PERP', markPrice: moved ? '101000' : '100000', indexPrice: '100000' }],
          asOf: at,
          reportedAt: at,
        });
      }
      if (path === '/spot-now') {
        return Response.json({
          venueId: 'practice',
          value: [{ symbol: 'BTC-USDC', bid: moved ? '100990' : '99990', ask: '100010', newest: null }],
          asOf: at,
          reportedAt: at,
        });
      }
      if (path === '/spot-days') {
        return Response.json({
          venueId: 'practice',
          value: [{ symbol: 'BTC-USDC', openPrice: moved ? '99500' : '98000' }],
          asOf: at,
          reportedAt: at,
        });
      }
      throw new Error(`unexpected path ${path}`);
    });
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 1_000, fetch: said });

    const [p1, n1, d1] = [await venue.perpetualPrices(), await venue.spotNow(), await venue.spotDays()];
    const [p2, n2, d2] = [await venue.perpetualPrices(), await venue.spotNow(), await venue.spotDays()];
    expect(p2.value).toBe(p1.value);
    expect(n2.value).toBe(n1.value);
    expect(d2.value).toBe(d1.value);
    expect(p2.asOf.getTime()).toBeGreaterThan(p1.asOf.getTime());
    expect(n2.asOf.getTime()).toBeGreaterThan(n1.asOf.getTime());
    expect(d2.asOf.getTime()).toBeGreaterThan(d1.asOf.getTime());

    moved = true;
    const [p3, n3, d3] = [await venue.perpetualPrices(), await venue.spotNow(), await venue.spotDays()];
    expect(p3.value).not.toBe(p1.value);
    expect(n3.value).not.toBe(n1.value);
    expect(d3.value).not.toBe(d1.value);
    expect(formatAmount(p3.value[0]!.markPrice)).toBe('101000');
    expect(formatAmount(n3.value[0]!.bid!)).toBe('100990');
    expect(formatAmount(d3.value[0]!.openPrice!)).toBe('99500');
  });
});

describe('a market list in which some rows moved', () => {
  const row = (symbol: string, mark: string, more: Record<string, unknown> = {}) => ({
    symbol,
    tickSize: '0.1',
    markRule: { known: true, value: `"${symbol}" }],{ é漢😀 \\ ${'x'.repeat(600)}` },
    mark: { known: true, value: mark },
    index: { known: false },
    funding: { known: true, value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: '2026-12-27T05:00:00.000Z' } },
    ...more,
  });
  const list = (rows: readonly object[], second = 1) => {
    const at = new Date(second * 1_000).toISOString();
    return JSON.stringify({ venueId: 'practice', value: rows, asOf: at, reportedAt: at });
  };
  const connected = async () => {
    const said = { text: '' };
    const venue = await HttpUserVenue.connect({
      baseUrl: 'http://test.invalid',
      timeoutMs: 1_000,
      fetch: async (url) =>
        new URL(String(url)).pathname === '/venue'
          ? Response.json({ venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1 })
          : new Response(said.text),
    });
    const read = (text: string) => {
      said.text = text;
      return venue.markets(null);
    };
    return { read };
  };
  const [btc, eth, sol] = [row('BTC-PERP', '49188'), row('ETH-PERP', '1576.2'), row('SOL-PERP', '59.82')];

  // Catches: a price, a time or a new field of one market left as it was, or given to its neighbour, because the row was put together
  // from the last answer. Every other test reads one row, or a list in which every row is new.
  it('says exactly what reading the whole list says, and leaves the rows that stayed alone', async () => {
    const { read } = await connected();
    const eth2 = row('ETH-PERP', '1576.25');
    const eth3 = row('ETH-PERP', '9', { index: { known: true, value: '1577.26' }, funding: { known: false } });
    let last = await read(list([btc, eth, sol]));
    const steps: readonly (readonly [string, readonly number[]])[] = [
      [list([btc, eth2, sol], 2), [0, 2]],
      [list([btc, eth3, row('SOL-PERP', '60')], 3), [0]],
      [list([btc, eth, row('SOL-PERP', '60')], 4), [0, 2]],
      [list([btc, row('ETH-PERP', '1576.2', { zone: 'x' }), sol], 5), [0]],
      [list([row('BTC-PERP', '49188', { mark: null }), eth, sol], 6), []],
      [list([eth, btc, sol], 7), [2]],
      [list([eth, btc, sol, eth2], 8), []],
      [list([eth, sol], 9), []],
      [list([], 10), []],
      [list([btc, eth, sol], 11), []],
      [
        list([btc, eth, sol], 11).replace(
          '"mark":{"known":true,"value":"1576.2"}',
          '"mark":{"known":true,"value":"1"},"mark":{"known":false}',
        ),
        [0, 2],
      ],
    ];
    for (const [text, stayed] of steps) {
      const now = await read(text);
      const whole = readVenueAnswer<AsOf<UserVenueMarket[]>>(text);
      expect(now).toEqual(whole);
      expect(venueWireText(now)).toBe(venueWireText(whole));
      expect(JSON.stringify(encodeVenueWire(now))).toBe(JSON.stringify(encodeVenueWire(whole)));
      for (const i of stayed) expect(now.value[i]).toBe(last.value[i]);
      last = now;
    }
  });

  // Catches: a row that moved read more loosely than a whole list, so that a number in place of an amount, or a cut answer, is shown.
  it('refuses in a moved row what it refuses in a whole list', async () => {
    const good = list([btc, eth, sol]);
    const mark = '"value":"1576.2"';
    for (const bad of [
      good.replace('"tickSize":"0.1","markRule":{"known":true,"value":"\\"ETH', '"tickSize":0.1,"markRule":{"known":true,"value":"\\"ETH'),
      good.replace(mark, '"value":"n/a"'),
      good.replace(mark, '"value":"1576.2'),
      good.replace(mark, '"value":'),
      good.replace(mark, '"value":"1576.2"]'),
      good.replace(mark, `${mark}}},{"mark":{"known":true,${mark}`).slice(0, -1),
    ]) {
      expect(bad).not.toBe(good);
      const refusal = async (first: string | null) => {
        const { read } = await connected();
        if (first !== null) await read(first);
        return read(bad).then(
          () => 'no refusal',
          (e: Error) => `${e.message}: ${String(e.cause)}`,
        );
      };
      expect(await refusal(good)).toBe(await refusal(null));
      expect(await refusal(good)).toContain('gave no usable answer');
    }
  });
});

describe('what the reader keeps in memory', () => {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  const alive = async (kept: readonly WeakRef<object>[]) => {
    await new Promise((resolve) => setImmediate(resolve));
    collect();
    return kept.filter((k) => k.deref() !== undefined).length;
  };
  /** Every answer is a list of `rows` markets nobody has read before, under a name of its own. */
  const moving = async (rows: number) => {
    let mark = 0;
    return HttpUserVenue.connect({
      baseUrl: 'http://test.invalid',
      timeoutMs: 1_000,
      fetch: async (url) => {
        if (new URL(String(url)).pathname === '/venue')
          return Response.json({ venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator', practice: true }, chainId: 1 });
        mark += 1;
        const value = Array.from({ length: rows }, (_, i) => ({
          symbol: `C${i}-PERP`,
          markPrice: `${mark}.5`,
          markRule: 'x'.repeat(1_000),
        }));
        const at = new Date(mark * 1_000).toISOString();
        return Response.json({ venueId: 'practice', value, asOf: at, reportedAt: at }, { headers: { etag: `"v${mark}"` } });
      },
    });
  };

  // Catches: every version of a market list staying in memory while prices move, until the service has none left.
  it('lets a market list go once prices have moved on', async () => {
    const venue = await moving(2);
    const seen: WeakRef<object>[] = [];
    for (let i = 0; i < 40; i += 1) seen.push(new WeakRef((await venue.markets(null)).value));
    expect(await alive(seen)).toBeLessThanOrEqual(5);
    expect((await venue.markets(null)).value).toHaveLength(2);
  });

  // Catches: one long answer for each of many accounts staying in memory because only their number was limited.
  it('keeps long answers up to a weight, whoever asked for them', async () => {
    const venue = await moving(2_000);
    const seen: WeakRef<object>[] = [];
    for (let i = 0; i < 40; i += 1)
      seen.push(new WeakRef((await venue.markets({ venueId: 'practice', owner: `0x${i}`, subAccount: null })).value));
    const left = await alive(seen);
    expect(left).toBeGreaterThan(5);
    expect(left).toBeLessThanOrEqual(12);
  });

  // Catches: a full store that throws away what is still being asked for, and one that hands a person somebody else's answer afterwards.
  it('throws the oldest away first, and nobody gets the list of another after that', async () => {
    const asked: string[] = [];
    const venue = await HttpUserVenue.connect({
      baseUrl: 'http://test.invalid',
      timeoutMs: 1_000,
      fetch: async (url, init) => {
        if (new URL(String(url)).pathname === '/venue')
          return Response.json({ venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator', practice: true }, chainId: 1 });
        const { owner } = (JSON.parse(String(init?.body)) as { account: { owner: string } }).account;
        const [etag, at] = [`"${owner}"`, new Date().toISOString()];
        const again = new Headers(init?.headers).get('if-none-match');
        asked.push(`${owner} ${again === null ? 'whole' : 'again'}`);
        if (again === etag) return new Response(null, { status: 304, headers: { etag, 'x-venue-as-of': at, 'x-venue-reported-at': at } });
        const value = Array.from({ length: 2_000 }, (_, i) => ({ symbol: `${owner}-${i}`, status: 'x'.repeat(1_000) }));
        return Response.json({ venueId: 'practice', account: owner, value, asOf: at, reportedAt: at }, { headers: { etag } });
      },
    });
    const history = async (owner: string) => (await venue.orderHistory({ venueId: 'practice', owner, subAccount: null })).value;
    const open = await history('open');
    for (let i = 0; i < 30; i += 1) {
      expect(await history(`0x${i}`)).toHaveLength(2_000);
      expect(await history('open')).toBe(open);
    }
    expect(asked.filter((a) => a === 'open whole')).toHaveLength(1);
    for (const owner of ['0x0', '0x29', '0x1', 'open'])
      expect(new Set((await history(owner)).map((row) => String(Reflect.get(row, 'symbol')).split('-')[0]))).toEqual(new Set([owner]));
    expect(asked.slice(-4)).toEqual(['0x0 whole', '0x29 again', '0x1 whole', 'open again']);
  });
});

describe('concurrent read singleflight', () => {
  const venueInfo = { venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1, deposit: null };
  const acct = (owner: string) => ({ venueId: 'practice', owner, subAccount: null });

  function deferredFetch() {
    const pending: Array<{ path: string; body: string; release: (res: Response) => void }> = [];
    const calls: Array<{ path: string; body: string }> = [];
    const fetchImpl = vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/venue') return Response.json(venueInfo);
      const body = String(init?.body ?? '');
      calls.push({ path, body });
      return new Promise<Response>((resolve) => {
        pending.push({ path, body, release: resolve });
      });
    });
    return { pending, calls, fetchImpl };
  }

  // Catches: a look for a trade that was just made, answered by a list of fills that was asked for before it, here or kept at the venue.
  it('reads the fills anew for everybody who asks for fresh ones, and tells the venue so', async () => {
    const { pending, calls, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2000, fetch: fetchImpl });
    const read = (opts?: { fresh: boolean }) => venue.fills(acct('0x01'), new Date(0), false, opts);
    const results = [read(), read(), read({ fresh: false }), read({ fresh: true }), read({ fresh: true })];
    const asked = calls.filter(({ path }) => path === '/fills');
    expect(asked).toHaveLength(3);
    pending.forEach(({ release }, at) =>
      release(Response.json({ venueId: 'practice', value: [], asOf: `2026-12-24T10:00:0${at}.000Z`, reportedAt: null })),
    );
    expect((await Promise.all(results)).map((r) => r.asOf.getUTCSeconds())).toEqual([0, 0, 0, 1, 2]);
    expect(asked.map(({ body }) => JSON.parse(String(body)).opts)).toEqual([undefined, { fresh: true }, { fresh: true }]);
  });

  // Catches: a second confirmation inheriting a leverage read begun before another device changed the setting.
  it('each confirmation reads for itself, even with another confirmation pending', async () => {
    const { pending, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2000, fetch: fetchImpl });
    const read = (fresh = false) => venue.leverage(acct('0x01'), 'BTC-PERP', fresh ? { fresh } : undefined);
    const results = [read(), read(), read(true), read(true)];
    expect(pending).toHaveLength(3);
    for (const [index, leverageBps] of [
      [2, 100_000],
      [1, 50_000],
      [0, 20_000],
    ] as const) {
      pending[index]!.release(
        Response.json({
          venueId: 'practice',
          value: { symbol: 'BTC-PERP', leverageBps, marginMode: 'cross' },
          asOf: '2026-12-24T10:00:00.000Z',
          reportedAt: null,
        }),
      );
    }
    expect((await Promise.all(results)).map((r) => r.value?.leverageBps)).toEqual([20_000, 20_000, 50_000, 100_000]);
  });

  // Catches: a look for the stop behind a new trade, answered by a list of orders that was asked for before that stop was in it.
  it('reads the list of orders anew for everybody who asks for a fresh one, while others share theirs', async () => {
    const { pending, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2000, fetch: fetchImpl });
    const read = (opts?: { fresh: boolean }) => venue.orderHistory!(acct('0x01'), opts);
    const results = [read(), read(), read({ fresh: true }), read({ fresh: true })];
    expect(pending).toHaveLength(3);
    pending.forEach(({ release }, at) =>
      release(Response.json({ venueId: 'practice', value: [], asOf: `2026-12-24T10:00:0${at}.000Z`, reportedAt: null })),
    );
    expect((await Promise.all(results)).map((r) => r.asOf.getUTCSeconds())).toEqual([0, 0, 1, 2]);
  });

  // Catches: duplicate concurrent reads storming the venue, different accounts sharing a response, or /prepare and /submit ever coalescing.
  it('coalesces identical concurrent pure reads within the same lane, isolates accounts and lanes, and never deduplicates /prepare or /submit', async () => {
    const { pending, calls, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2_000, fetch: fetchImpl });
    const at = '2026-12-24T10:00:00.000Z';

    const p1 = venue.balances(acct('0x01'));
    const p2 = venue.balances(acct('0x01'));
    const pOther = venue.balances(acct('0x02'));
    const pOrderLane = inOrderLane(() => venue.balances(acct('0x01')));
    const pWatchLane = inWatchLane(() => venue.balances(acct('0x01')));
    expect(calls).toHaveLength(4);
    expect(pending).toHaveLength(4);

    for (const item of pending.splice(0)) {
      const { account } = JSON.parse(item.body) as { account: { owner: string } };
      const free = account.owner === '0x01' ? '100' : '250';
      item.release(
        Response.json({
          venueId: 'practice',
          value: [{ asset: 'USDC', free, locked: '0', total: free }],
          asOf: at,
          reportedAt: at,
        }),
      );
    }

    const [r1, r2, rOther, rOrder, rWatch] = await Promise.all([p1, p2, pOther, pOrderLane, pWatchLane]);
    expect(r2).toBe(r1);
    expect(r1.value.map((b) => formatAmount(b.free))).toEqual(['100']);
    expect(rOther.value.map((b) => formatAmount(b.free))).toEqual(['250']);
    expect(rOrder.value.map((b) => formatAmount(b.free))).toEqual(['100']);
    expect(rWatch.value.map((b) => formatAmount(b.free))).toEqual(['100']);

    // A sequential read after completion fires a fresh request (singleflight only, no TTL caching).
    const p3 = venue.balances(acct('0x01'));
    expect(calls).toHaveLength(5);
    pending.splice(0)[0]?.release(
      Response.json({
        venueId: 'practice',
        value: [{ asset: 'USDC', free: '101', locked: '0', total: '101' }],
        asOf: at,
        reportedAt: at,
      }),
    );
    const r3 = await p3;
    expect(r3.value.map((b) => formatAmount(b.free))).toEqual(['101']);

    // Concurrent /fills page reads coalesce within the same lane and account.
    const f1 = venue.fills(acct('0x01'), new Date(0), true);
    const f2 = venue.fills(acct('0x01'), new Date(0), true);
    expect(calls.filter((c) => c.path === '/fills')).toHaveLength(1);
    pending.splice(0)[0]?.release(Response.json({ venueId: 'practice', value: [], asOf: at, reportedAt: at }));
    const [fills1, fills2] = await Promise.all([f1, f2]);
    expect(fills1.value).toEqual([]);
    expect(fills2.value).toEqual([]);

    // /prepare and /submit MUST NEVER coalesce even with identical concurrent inputs.
    const signer = { role: 'owner' as const, address: '0x01' };
    const intent = { kind: 'cancel_order' as const, symbol: 'BTC-PERP', clientOrderKey: 'k1' };
    const prep1 = venue.prepare(acct('0x01'), signer, intent);
    const prep2 = venue.prepare(acct('0x01'), signer, intent);
    expect(calls.filter((c) => c.path === '/prepare')).toHaveLength(2);
    for (const [i, item] of pending.splice(0).entries()) {
      item.release(
        Response.json({
          venueId: 'practice',
          account: acct('0x01'),
          signer,
          intent,
          nonce: String(i + 1),
          venueClientOrderId: null,
          typedData: { domain: {}, types: {}, primaryType: 'T', message: {} },
          digest: `0x${String(i + 1).repeat(64)}`,
          builderFee: null,
          preparedAt: at,
        }),
      );
    }
    const [prepared1, prepared2] = await Promise.all([prep1, prep2]);
    expect(prepared1.nonce).toBe('1');
    expect(prepared2.nonce).toBe('2');

    const sig = { signedBy: '0x01', digest: prepared1.digest, signature: '0xabcd' };
    const sub1 = venue.submit(prepared1, sig);
    const sub2 = venue.submit(prepared1, sig);
    expect(calls.filter((c) => c.path === '/submit')).toHaveLength(2);
    for (const item of pending.splice(0))
      item.release(Response.json({ definite: true, accepted: true, venueRef: '1', order: null, asOf: at }));
    const [o1, o2] = await Promise.all([sub1, sub2]);
    expect(o1).toEqual({ definite: true, accepted: true, venueRef: '1', order: null, asOf: new Date(at) });
    expect(o2).toEqual({ definite: true, accepted: true, venueRef: '1', order: null, asOf: new Date(at) });
  });

  it('clears the in-flight entry after a failure so the next retry sends a fresh request', async () => {
    const { pending, calls, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2_000, fetch: fetchImpl });
    const at = '2026-12-24T10:00:00.000Z';

    const p1 = venue.positions(acct('0x01'));
    const p2 = venue.positions(acct('0x01'));
    expect(calls).toHaveLength(1);
    pending.splice(0)[0]?.release(new Response('bad gateway', { status: 502 }));
    await expect(p1).rejects.toThrow();
    await expect(p2).rejects.toThrow();

    const retry = venue.positions(acct('0x01'));
    expect(calls).toHaveLength(2);
    pending.splice(0)[0]?.release(Response.json({ venueId: 'practice', value: [], asOf: at, reportedAt: at }));
    expect((await retry).value).toEqual([]);
  });

  // Catches: a post-submit or post-mutation account read joining a pre-mutation in-flight read and returning stale balances/positions.
  it('never joins an in-flight account read started before submit() or account mutation, while leaving other accounts unaffected', async () => {
    const { pending, calls, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2_000, fetch: fetchImpl });
    const t0 = '2026-12-24T10:00:00.000Z';
    const t1 = '2026-12-24T10:00:01.000Z';
    const t2 = '2026-12-24T10:00:02.000Z';
    const prepared = {
      venueId: 'practice',
      account: acct('0x01'),
      signer: { role: 'owner' as const, address: '0x01' },
      intent: { kind: 'cancel_order' as const, symbol: 'BTC-PERP', clientOrderKey: 'k1' },
      nonce: '1',
      venueClientOrderId: null,
      typedData: { domain: {}, types: {}, primaryType: 'T', message: {} },
      digest: `0x${'1'.repeat(64)}`,
      builderFee: null,
      preparedAt: new Date(t0),
    };
    const sig = { signedBy: '0x01', digest: prepared.digest, signature: '0xabcd' };

    const preSubmit = venue.positions(acct('0x01'));
    const preSubmitFills = venue.fills(acct('0x01'), new Date(0), true);
    const otherAccount = venue.positions(acct('0x02'));
    expect(calls).toHaveLength(3);

    // Starting submit() bumps the account's epoch so a read started mid-submit cannot join the pre-submit read.
    const sub = venue.submit(prepared, sig);
    expect(calls).toHaveLength(4);
    const duringSubmit = venue.positions(acct('0x01'));
    const otherCoalesced = venue.positions(acct('0x02'));
    expect(calls).toHaveLength(5);

    // Settling submit() bumps the epoch again so post-submit reads never join either pre-submit or mid-submit reads.
    const subItem = pending.find((p) => p.path === '/submit');
    pending.splice(pending.indexOf(subItem!), 1);
    subItem!.release(Response.json({ definite: true, accepted: true, venueRef: '1', order: null, asOf: t1 }));
    await sub;

    const postSubmit1 = venue.positions(acct('0x01'));
    const postSubmit2 = venue.positions(acct('0x01'));
    const postSubmitFills = venue.fills(acct('0x01'), new Date(0), true);
    expect(calls.filter((c) => c.path === '/positions' && c.body.includes('0x01'))).toHaveLength(3);
    expect(calls.filter((c) => c.path === '/fills')).toHaveLength(2);

    // Release pending reads with distinct timestamps so we prove post-submit reads never receive pre-submit responses.
    const positionsFor01 = pending.filter((p) => p.path === '/positions' && p.body.includes('0x01'));
    const positionsFor02 = pending.filter((p) => p.path === '/positions' && p.body.includes('0x02'));
    const fillsFor01 = pending.filter((p) => p.path === '/fills');
    positionsFor01[0]!.release(Response.json({ venueId: 'practice', value: [], asOf: t0, reportedAt: t0 }));
    positionsFor01[1]!.release(Response.json({ venueId: 'practice', value: [], asOf: t1, reportedAt: t1 }));
    positionsFor01[2]!.release(Response.json({ venueId: 'practice', value: [], asOf: t2, reportedAt: t2 }));
    positionsFor02[0]!.release(Response.json({ venueId: 'practice', value: [], asOf: t0, reportedAt: t0 }));
    fillsFor01[0]!.release(Response.json({ venueId: 'practice', value: [], asOf: t0, reportedAt: t0 }));
    fillsFor01[1]!.release(Response.json({ venueId: 'practice', value: [], asOf: t2, reportedAt: t2 }));
    pending.length = 0;

    const [rPre, rDuring, rPost1, rPost2, rOther, rOther2, rFillsPre, rFillsPost] = await Promise.all([
      preSubmit,
      duringSubmit,
      postSubmit1,
      postSubmit2,
      otherAccount,
      otherCoalesced,
      preSubmitFills,
      postSubmitFills,
    ]);
    expect(rPre.asOf).toEqual(new Date(t0));
    expect(rDuring.asOf).toEqual(new Date(t1));
    expect(rPost1.asOf).toEqual(new Date(t2));
    expect(rPost2).toBe(rPost1);
    expect(rOther2).toBe(rOther);
    expect(rFillsPre.asOf).toEqual(new Date(t0));
    expect(rFillsPost.asOf).toEqual(new Date(t2));

    // A failed/unknown submit and mutating account-copy calls also bump the epoch on start and settle.
    const preFailedSub = venue.balances(acct('0x01'));
    const failedSub = venue.submit(prepared, sig);
    const failedSubItem = pending.find((p) => p.path === '/submit');
    pending.splice(pending.indexOf(failedSubItem!), 1);
    failedSubItem!.release(new Response('bad gateway', { status: 502 }));
    expect(await failedSub).toEqual({ definite: false, reason: 'venue_error_after_send' });
    const postFailedSub = venue.balances(acct('0x01'));
    expect(calls.filter((c) => c.path === '/balances')).toHaveLength(2);
    for (const item of pending.splice(0)) item.release(Response.json({ venueId: 'practice', value: [], asOf: t2, reportedAt: t2 }));
    await Promise.all([preFailedSub, postFailedSub]);

    const preUndo = venue.balances(acct('0x01'));
    const undo = venue.undoCopy(acct('0x01'), { stands: 'copy-1', evenTraded: false });
    const undoItem = pending.find((p) => p.path === '/undo-copy');
    pending.splice(pending.indexOf(undoItem!), 1);
    undoItem!.release(Response.json({ venueId: 'practice', value: { stands: null }, asOf: t2, reportedAt: t2 }));
    await undo;
    const postUndo = venue.balances(acct('0x01'));
    expect(calls.filter((c) => c.path === '/balances')).toHaveLength(4);
    for (const item of pending.splice(0)) item.release(Response.json({ venueId: 'practice', value: [], asOf: t2, reportedAt: t2 }));
    await Promise.all([preUndo, postUndo]);
  });

  // Catches: duplicate concurrent /order-by-client-id or /withdrawal reads hammering the venue, or post-submit lookups joining stale pre-submit reads.
  it('coalesces concurrent /order-by-client-id and /withdrawal reads, isolates keys and lanes, and invalidates on submit()', async () => {
    const { pending, calls, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2_000, fetch: fetchImpl });
    const t0 = '2026-12-24T10:00:00.000Z';
    const t1 = '2026-12-24T10:00:01.000Z';
    const t2 = '2026-12-24T10:00:02.000Z';

    const o1 = venue.orderByClientId(acct('0x01'), 'cloid-1');
    const o2 = venue.orderByClientId(acct('0x01'), 'cloid-1');
    const oOtherId = venue.orderByClientId(acct('0x01'), 'cloid-2');
    const oOtherAcct = venue.orderByClientId(acct('0x02'), 'cloid-1');
    const oOrderLane = inOrderLane(() => venue.orderByClientId(acct('0x01'), 'cloid-1'));
    expect(calls.filter((c) => c.path === '/order-by-client-id')).toHaveLength(4);

    const w1 = venue.withdrawal(acct('0x01'), '1001');
    const w2 = venue.withdrawal(acct('0x01'), '1001');
    const wOtherNonce = venue.withdrawal(acct('0x01'), '1002');
    const wOtherAcct = venue.withdrawal(acct('0x02'), '1001');
    const wWatchLane = inWatchLane(() => venue.withdrawal(acct('0x01'), '1001'));
    expect(calls.filter((c) => c.path === '/withdrawal')).toHaveLength(4);

    for (const item of pending.splice(0)) item.release(Response.json({ venueId: 'practice', value: null, asOf: t0, reportedAt: t0 }));
    const [ro1, ro2, , , , rw1, rw2] = await Promise.all([
      o1,
      o2,
      oOtherId,
      oOtherAcct,
      oOrderLane,
      w1,
      w2,
      wOtherNonce,
      wOtherAcct,
      wWatchLane,
    ]);
    expect(ro2).toBe(ro1);
    expect(rw2).toBe(rw1);

    // Epoch invalidation: submit() for 0x01 invalidates in-flight /order-by-client-id and /withdrawal for 0x01, never for 0x02.
    const prepared = {
      venueId: 'practice',
      account: acct('0x01'),
      signer: { role: 'owner' as const, address: '0x01' },
      intent: { kind: 'cancel_order' as const, symbol: 'BTC-PERP', clientOrderKey: 'k1' },
      nonce: '1',
      venueClientOrderId: null,
      typedData: { domain: {}, types: {}, primaryType: 'T', message: {} },
      digest: `0x${'2'.repeat(64)}`,
      builderFee: null,
      preparedAt: new Date(t0),
    };
    const sig = { signedBy: '0x01', digest: prepared.digest, signature: '0xabcd' };

    const preOrder = venue.orderByClientId(acct('0x01'), 'cloid-1');
    const preWithdraw = venue.withdrawal(acct('0x01'), '1001');
    const otherPreOrder = venue.orderByClientId(acct('0x02'), 'cloid-1');

    const sub = venue.submit(prepared, sig);
    const otherDuringOrder = venue.orderByClientId(acct('0x02'), 'cloid-1');
    const subItem = pending.find((p) => p.path === '/submit')!;
    pending.splice(pending.indexOf(subItem), 1);
    subItem.release(Response.json({ definite: true, accepted: true, venueRef: '1', order: null, asOf: t1 }));
    await sub;

    const postOrder1 = venue.orderByClientId(acct('0x01'), 'cloid-1');
    const postOrder2 = venue.orderByClientId(acct('0x01'), 'cloid-1');
    const postWithdraw1 = venue.withdrawal(acct('0x01'), '1001');
    const postWithdraw2 = venue.withdrawal(acct('0x01'), '1001');

    const orders01 = pending.filter((p) => p.path === '/order-by-client-id' && p.body.includes('0x01'));
    const orders02 = pending.filter((p) => p.path === '/order-by-client-id' && p.body.includes('0x02'));
    const withdraws01 = pending.filter((p) => p.path === '/withdrawal' && p.body.includes('0x01'));
    expect(orders01).toHaveLength(2);
    expect(orders02).toHaveLength(1);
    expect(withdraws01).toHaveLength(2);

    orders01[0]!.release(Response.json({ venueId: 'practice', value: null, asOf: t0, reportedAt: t0 }));
    orders01[1]!.release(Response.json({ venueId: 'practice', value: null, asOf: t2, reportedAt: t2 }));
    orders02[0]!.release(Response.json({ venueId: 'practice', value: null, asOf: t0, reportedAt: t0 }));
    withdraws01[0]!.release(Response.json({ venueId: 'practice', value: null, asOf: t0, reportedAt: t0 }));
    withdraws01[1]!.release(Response.json({ venueId: 'practice', value: null, asOf: t2, reportedAt: t2 }));
    pending.length = 0;

    const [rPreO, rPostO1, rPostO2, rPreW, rPostW1, rPostW2, rOtherO1, rOtherO2] = await Promise.all([
      preOrder,
      postOrder1,
      postOrder2,
      preWithdraw,
      postWithdraw1,
      postWithdraw2,
      otherPreOrder,
      otherDuringOrder,
    ]);
    expect(rPreO.asOf).toEqual(new Date(t0));
    expect(rPostO1.asOf).toEqual(new Date(t2));
    expect(rPostO2).toBe(rPostO1);
    expect(rPreW.asOf).toEqual(new Date(t0));
    expect(rPostW1.asOf).toEqual(new Date(t2));
    expect(rPostW2).toBe(rPostW1);
    expect(rOtherO2).toBe(rOtherO1);
  });
});

describe('HTTP ETag 304 reuse and per-account invalidation', () => {
  const venueInfo = { venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1, deposit: null };
  const acct = (owner: string, subAccount: string | null = null) => ({ venueId: 'practice', owner, subAccount });

  // Catches: two accounts sharing cached ETags, submit()/account mutations failing to evict cached ETags,
  // reportedAt null vs Date vs undefined being confused on 304, or /prepare and /submit ever sending If-None-Match.
  it('reconstructs exact AsOf on 304, isolates accounts and sub-accounts, evicts on submit/mutation, and rejects malformed 304', async () => {
    const requests: Array<{ path: string; body: string; ifNoneMatch: string | null }> = [];
    const t0 = '2026-12-24T10:00:00.000Z';
    const t1 = '2026-12-24T10:00:01.000Z';
    const t2 = '2026-12-24T10:00:02.000Z';
    const t3 = '2026-12-24T10:00:03.000Z';
    let next304ReportedAt: 'date' | 'null' | 'omit' | 'invalid-asof' | 'mismatch-etag' = 'date';

    const fetchImpl = vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/venue') return Response.json(venueInfo);
      const body = String(init?.body ?? '');
      const ifNoneMatch = new Headers(init?.headers).get('if-none-match');
      requests.push({ path, body, ifNoneMatch });

      if (path === '/balances') {
        const { account } = JSON.parse(body) as { account: { owner: string; subAccount: string | null } };
        const key = `${account.owner}:${account.subAccount ?? ''}`;
        const etag = `"v-${key}"`;
        if (ifNoneMatch === etag) {
          if (next304ReportedAt === 'invalid-asof') {
            return new Response(null, { status: 304, headers: { etag, 'x-venue-as-of': 'not-a-date' } });
          }
          if (next304ReportedAt === 'mismatch-etag') {
            return new Response(null, { status: 304, headers: { etag: '"v-wrong"', 'x-venue-as-of': t2 } });
          }
          const headers: Record<string, string> = { etag, 'x-venue-as-of': t1 };
          if (next304ReportedAt === 'date') headers['x-venue-reported-at'] = t0;
          else if (next304ReportedAt === 'null') headers['x-venue-reported-at'] = 'null';
          return new Response(null, { status: 304, headers });
        }
        const free = account.owner === '0x01' ? (account.subAccount ? '50' : '100') : '250';
        return new Response(
          JSON.stringify({
            venueId: 'practice',
            account: key,
            value: [{ asset: 'USDC', free, locked: '0', total: free }],
            asOf: t0,
            reportedAt: t0,
          }),
          { status: 200, headers: { 'content-type': 'application/json', etag } },
        );
      }

      if (path === '/prepare') {
        return Response.json({
          venueId: 'practice',
          account: acct('0x01'),
          signer: { role: 'owner', address: '0x01' },
          intent: { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: 'k1' },
          nonce: '1',
          venueClientOrderId: null,
          typedData: { domain: {}, types: {}, primaryType: 'T', message: {} },
          digest: `0x${'1'.repeat(64)}`,
          builderFee: null,
          preparedAt: t2,
        });
      }
      if (path === '/submit') {
        return Response.json({ definite: true, accepted: true, venueRef: '1', order: null, asOf: t2 });
      }
      if (path === '/undo-copy') {
        return Response.json({ venueId: 'practice', value: { stands: null }, asOf: t3, reportedAt: t3 });
      }
      return new Response('not found', { status: 404 });
    });

    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2_000, fetch: fetchImpl });

    // Strict per-account and per-subAccount ETag isolation.
    const a1 = await venue.balances(acct('0x01'));
    const a1Sub = await venue.balances(acct('0x01', '0xsub'));
    const a2 = await venue.balances(acct('0x02'));
    expect(requests.slice(0, 3).map((r) => r.ifNoneMatch)).toEqual([null, null, null]);
    expect(a1.value.map((b) => formatAmount(b.free))).toEqual(['100']);
    expect(a1Sub.value.map((b) => formatAmount(b.free))).toEqual(['50']);
    expect(a2.value.map((b) => formatAmount(b.free))).toEqual(['250']);

    // 304 with Date, null, and omitted reportedAt preserves exact object reference and exact reportedAt semantics.
    next304ReportedAt = 'date';
    const a1Date = await venue.balances(acct('0x01'));
    expect(a1Date.value).toBe(a1.value);
    expect(a1Date.venueId).toBe('practice');
    expect(a1Date.account).toBe('0x01:');
    expect(a1Date.asOf).toEqual(new Date(t1));
    expect(a1Date.reportedAt).toEqual(new Date(t0));
    expect(isLastingWire(a1Date.value)).toBe(true);
    expect(venueWireText(a1Date)).toBe(JSON.stringify(encodeVenueWire(a1Date)));

    next304ReportedAt = 'null';
    const a1Null = await venue.balances(acct('0x01'));
    expect(a1Null.value).toBe(a1.value);
    expect(a1Null.reportedAt).toBeNull();

    next304ReportedAt = 'omit';
    const a1Omit = await venue.balances(acct('0x01'));
    expect(a1Omit.value).toBe(a1.value);
    expect('reportedAt' in a1Omit).toBe(false);

    // Malformed 304 (invalid x-venue-as-of or mismatched ETag) surfaces as a clean venue_down refusal.
    next304ReportedAt = 'invalid-asof';
    await expect(venue.balances(acct('0x01'))).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    next304ReportedAt = 'mismatch-etag';
    await expect(venue.balances(acct('0x01'))).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    next304ReportedAt = 'date';

    // /prepare and /submit never send If-None-Match; submit() evicts 0x01's cached ETags while keeping 0x02's intact.
    const prepared = await venue.prepare(
      acct('0x01'),
      { role: 'owner', address: '0x01' },
      { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: 'k1' },
    );
    expect(requests.at(-1)).toMatchObject({ path: '/prepare', ifNoneMatch: null });

    await venue.submit(prepared, { signedBy: '0x01', digest: prepared.digest, signature: '0xabcd' });
    expect(requests.at(-1)).toMatchObject({ path: '/submit', ifNoneMatch: null });

    // After submit() for 0x01: 0x01 and 0x01/sub send NO If-None-Match, while 0x02 STILL sends its cached ETag.
    await venue.balances(acct('0x01'));
    expect(requests.at(-1)?.ifNoneMatch).toBeNull();
    await venue.balances(acct('0x01', '0xsub'));
    expect(requests.at(-1)?.ifNoneMatch).toBeNull();
    const a2Again = await venue.balances(acct('0x02'));
    expect(requests.at(-1)?.ifNoneMatch).toBe('"v-0x02:"');
    expect(a2Again.value).toBe(a2.value);

    // Account-mutating reads (e.g. /undo-copy) also clear cached ETags for that account only.
    await venue.balances(acct('0x01'));
    expect(requests.at(-1)?.ifNoneMatch).toBe('"v-0x01:"');
    await venue.undoCopy(acct('0x01'), { stands: 'copy-1', evenTraded: false });
    expect(requests.at(-1)).toMatchObject({ path: '/undo-copy', ifNoneMatch: null });
    await venue.balances(acct('0x01'));
    expect(requests.at(-1)?.ifNoneMatch).toBeNull();
    await venue.balances(acct('0x02'));
    expect(requests.at(-1)?.ifNoneMatch).toBe('"v-0x02:"');
  });
});
