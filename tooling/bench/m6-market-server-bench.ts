import { Session } from 'node:inspector/promises';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { MarketReader } from 'REPO/packages/market-reader/src/index.js';
import type { ReaderFetch, ReaderSocket } from 'REPO/packages/market-reader/src/door.js';
import { PracticeVenue } from 'REPO/packages/venue-practice/src/venue.js';
import { PracticeStore } from 'REPO/packages/venue-practice/src/store.js';
import { userVenueHandler } from 'REPO/packages/venue-hyperliquid/src/http-server.js';
import { HttpUserVenue } from 'REPO/services/svc-trade/src/venue/http-user-venue.js';
import { parseAmount } from 'REPO/packages/ledger-client/src/money.js';
import http from 'node:http';

const LABEL = process.argv[2] ?? 'baseline';
const SIM_SECONDS = Number(process.argv[3] ?? '180');
const PROF_OUT = process.argv[4] ?? '';

interface SentMsg {
  readonly method: string;
  readonly subscription?: { readonly type: string; readonly c?: string; readonly coin?: string; readonly dex?: string };
}

class BenchSocket implements ReaderSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly active = new Set<string>();
  constructor(readonly url: string) {}
  send(data: string): void {
    const msg: SentMsg = JSON.parse(data);
    if (msg.method === 'ping') {
      queueMicrotask(() => this.onmessage?.({ data: '{"channel":"pong"}' }));
      return;
    }
    if (!msg.subscription) return;
    const s = msg.subscription;
    const about = s.c ?? s.coin ?? s.dex;
    const key = about === undefined ? s.type : `${s.type}:${about}`;
    if (msg.method === 'subscribe') this.active.add(key);
    else this.active.delete(key);
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ channel: 'subscriptionResponse', data: msg }) }));
  }
  close(): void {}
  open(): void {
    this.onopen?.();
  }
  raw(data: string): void {
    this.onmessage?.({ data });
  }
}

const MAIN_COINS = Array.from({ length: 260 }, (_, i) => (i === 0 ? 'BTC' : i === 1 ? 'ETH' : i === 2 ? 'SOL' : `M${i}`));
const XYZ_COINS = Array.from({ length: 64 }, (_, i) => (i === 0 ? 'xyz:TSLA' : i === 1 ? 'xyz:NVDA' : i === 2 ? 'xyz:GOLD' : `xyz:S${i}`));
const ALL_324 = [...MAIN_COINS, ...XYZ_COINS];
const TOP_150 = ALL_324.slice(0, 150);
const BOOKED_37 = ALL_324.slice(0, 37);

const makeCtx = (mark: string, vol: string) => ({
  markPx: mark,
  oraclePx: mark,
  prevDayPx: '99.0',
  funding: '0.0000125',
  openInterest: '100.0',
  dayBaseVlm: '50.0',
  dayNtlVlm: vol,
});

function makeFetch(): ReaderFetch {
  const mainUni = MAIN_COINS.map((name) => ({ name, szDecimals: 4, maxLeverage: 20, marginTableId: 20 }));
  const xyzUni = XYZ_COINS.map((name) => ({
    name,
    szDecimals: 3,
    maxLeverage: 20,
    marginTableId: 20,
    onlyIsolated: true,
    deployerFeeScale: '1.0',
    growthMode: 'enabled',
  }));
  const mainCtxs = MAIN_COINS.map((_, i) => makeCtx(String(100 + i), String(1_000_000 - i * 1000)));
  const xyzCtxs = XYZ_COINS.map((_, i) => makeCtx(String(400 + i), String(500_000 - i * 1000)));
  return async (_url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    let answer: unknown;
    if (body.type === 'perpDexs') answer = [null, { name: 'xyz', fullName: 'XYZ', deployer: '0x1' }];
    else if (body.type === 'metaAndAssetCtxs')
      answer = body.dex === 'xyz' ? [{ universe: xyzUni, marginTables: [] }, xyzCtxs] : [{ universe: mainUni, marginTables: [] }, mainCtxs];
    else if (body.type === 'candleSnapshot') {
      const req = body.req as { startTime: number; endTime: number; interval: string };
      const step = req.interval === '1m' ? 60_000 : req.interval === '1h' ? 3_600_000 : 86_400_000;
      const out = [];
      for (let t = req.startTime; t <= req.endTime && out.length < 240; t += step) {
        out.push({ t, o: '100', h: '101', l: '99', c: '100.5', v: '10' });
      }
      answer = out;
    } else answer = [];
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
}

function buildFrames(seconds: number, baseMs: number) {
  const perSec: string[][] = [];
  const prices = ALL_324.map((_, i) => 100 + i);
  const vols = ALL_324.map((_, i) => 1_000_000 - i * 1000);
  let tid = 1;

  const initFrames: string[] = [];
  initFrames.push(
    JSON.stringify({
      channel: 'assetCtxs',
      data: { dex: '', ctxs: MAIN_COINS.map((_, i) => makeCtx(prices[i]!.toFixed(2), String(vols[i]))) },
    }),
  );
  initFrames.push(
    JSON.stringify({
      channel: 'assetCtxs',
      data: { dex: 'xyz', ctxs: XYZ_COINS.map((_, i) => makeCtx(prices[260 + i]!.toFixed(2), String(vols[260 + i]))) },
    }),
  );
  const initPrices = [...prices];
  for (let b = 0; b < BOOKED_37.length; b++) {
    const p = initPrices[b]!;
    const bids = Array.from({ length: 20 }, (_, lv) => ({ px: (p - 0.05 * (lv + 1)).toFixed(2), sz: (10 + lv).toFixed(2), n: 2 }));
    const asks = Array.from({ length: 20 }, (_, lv) => ({ px: (p + 0.05 * (lv + 1)).toFixed(2), sz: (10 + lv).toFixed(2), n: 2 }));
    initFrames.push(JSON.stringify({ channel: 'l2', data: { s: { coin: BOOKED_37[b], time: baseMs, levels: [bids, asks] } } }));
  }

  for (let s = 1; s <= seconds; s++) {
    const t = baseMs + s * 1_000;
    const frames: string[] = [];

    // Mutate ~20% of top 150 and ~10% of rest (realistic calm-to-normal market)
    for (let i = 0; i < 324; i++) {
      const mod = i < 150 ? 5 : 10;
      if ((i + s * 7) % mod === 0) {
        prices[i] = Number((prices[i]! + ((i + s) % 2 === 0 ? 1 : -1) * 0.01).toFixed(2));
      }
    }

    // 150 activeAssetCtx messages/s (tagged with channel key so benchmark only delivers subscribed channels, like real exchange)
    for (let i = 0; i < 150; i++) {
      frames.push(
        `SUB:activeAssetCtx:${TOP_150[i]}|${JSON.stringify({ channel: 'activeAssetCtx', data: { coin: TOP_150[i], ctx: makeCtx(prices[i]!.toFixed(2), String(vols[i])) } })}`,
      );
    }

    // 1 fastAssetCtxs/s
    const fastObj: Record<string, { markPx: string; oraclePx: string }> = {};
    for (let i = 0; i < 324; i++) {
      const px = prices[i]!.toFixed(2);
      fastObj[ALL_324[i]!] = { markPx: px, oraclePx: px };
    }
    const packedFast = deflateRawSync(Buffer.from(JSON.stringify(fastObj))).toString('base64');
    frames.push(JSON.stringify({ channel: 'fastAssetCtxs', data: packedFast }));

    // 40 l2 updates/s (realistic Hyperliquid delta format { p, s } updating existing levels within the 20-level book)
    for (let k = 0; k < 40; k++) {
      const idx = (s * 13 + k) % BOOKED_37.length;
      const coin = BOOKED_37[idx]!;
      const p0 = initPrices[idx]!;
      const lv = (s + k) % 5;
      const delta = {
        c: coin,
        t: t + k * 10,
        r: [[], []],
        l: [
          [{ p: (p0 - 0.05 * (lv + 1)).toFixed(2), s: (10 + ((s + k) % 9) + 0.25).toFixed(2) }],
          [{ p: (p0 + 0.05 * (lv + 1)).toFixed(2), s: (10 + ((s + k) % 7) + 0.5).toFixed(2) }],
        ],
      };
      const packed = deflateRawSync(Buffer.from(JSON.stringify(delta))).toString('base64');
      frames.push(JSON.stringify({ channel: 'l2', data: { c: packed } }));
    }

    // 40 trades frames/s (2 trades each = 80 trades/s)
    for (let k = 0; k < 40; k++) {
      const idx = (s * 11 + k * 3) % 100;
      const coin = ALL_324[idx]!;
      const px = prices[idx]!.toFixed(2);
      frames.push(
        JSON.stringify({
          channel: 'trades',
          data: [
            { coin, side: k % 2 === 0 ? 'B' : 'A', px, sz: '0.25', tid: tid++, time: t + k * 5 },
            { coin, side: k % 2 === 1 ? 'B' : 'A', px, sz: '0.50', tid: tid++, time: t + k * 5 + 1 },
          ],
        }),
      );
    }

    // 2 assetCtxs every 20s
    if (s % 20 === 0) {
      frames.push(
        JSON.stringify({
          channel: 'assetCtxs',
          data: { dex: '', ctxs: MAIN_COINS.map((_, i) => makeCtx(prices[i]!.toFixed(2), String(vols[i]))) },
        }),
      );
      frames.push(
        JSON.stringify({
          channel: 'assetCtxs',
          data: { dex: 'xyz', ctxs: XYZ_COINS.map((_, i) => makeCtx(prices[260 + i]!.toFixed(2), String(vols[260 + i]))) },
        }),
      );
    }

    perSec.push(frames);
  }
  return { initFrames, perSec };
}

const cpuMs = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};

async function run() {
  const baseMs = Date.UTC(2026, 11, 29, 4, 0, 0);
  const { initFrames, perSec } = buildFrames(SIM_SECONDS, baseMs);
  const clock = { now: baseMs };
  let sock!: BenchSocket;
  const store = new PracticeStore(':memory:');
  let reader!: MarketReader;
  let bookEvents = 0;
  let priceEvents = 0;
  let tradeEvents = 0;

  const venue = new PracticeVenue({
    id: 'intafaced-practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 84_532,
    deposit: null,
    store,
    markets: [],
    clock: () => new Date(clock.now),
    start: parseAmount('100000'),
    noStart: [],
    addresses: null,
    history: {
      candles: (q) => reader.candles(q),
      candlesSoFar: (q) => reader.candlesSoFar(q),
      wideBook: (q) => reader.wideBook(q),
      fundingHistory: (q) => reader.fundingHistory(q),
    },
    followBooks: (coins) => reader.followBooks(coins),
  });

  reader = new MarketReader({
    dexs: ['xyz'],
    clock: () => clock.now,
    connect: (url) => (sock = new BenchSocket(url)),
    fetch: makeFetch(),
    unpaced: true,
    warn: (m) => console.error('WARN:', m),
    events: {
      onBook: (b) => {
        bookEvents++;
        venue.onBook(b);
      },
      onPrices: (p) => {
        priceEvents++;
        venue.onPrices(p);
      },
      onTrades: (c, tr) => {
        tradeEvents += tr.length;
        venue.onTrades(c, tr);
      },
      onAway: (c, w) => venue.onAway(c, w),
    },
  });

  const markets = await reader.markets();
  venue.list(markets.map(({ dex, deployerFeeScale: _d, growthMode: _g, ...m }) => ({ ...m, dex: dex?.fullName ?? null })));
  const stopBooks = BOOKED_37.map((c) => venue.watchBook(`${c}-PERP`, 20, { onBook: () => {}, onRefusal: () => {} }));
  reader.watch(ALL_324);
  await new Promise((r) => setTimeout(r, 15));
  sock.open();
  await new Promise((r) => setTimeout(r, 15));
  for (let i = 0; i < 60 && sock.active.size < 514; i++) {
    clock.now += 100;
    Reflect.apply(Reflect.get(reader, 'tick'), reader, []);
    await new Promise((r) => setImmediate(r));
  }
  if (sock.active.size < 324) throw new Error(`expected >=324 active subs, got ${sock.active.size}`);
  clock.now = baseMs + 6_000;
  for (const f of initFrames) sock.raw(f);
  await new Promise((r) => setImmediate(r));
  // Seed live charts on top 40 coins x 6 intervals = 240 live charts (matches realistic beta hot set)
  // Silence background readAhead & readForSearches after seeding so steady-state WS + HTTP CPU is isolated cleanly
  const chartsObj = Reflect.get(reader, 'charts');
  Reflect.set(chartsObj, 'readingAhead', true);
  Reflect.set(chartsObj, 'readForSearches', () => {});
  for (const coin of ALL_324.slice(0, 40)) {
    for (const interval of ['1m', '3m', '5m', '15m', '30m', '1h'] as const) {
      await reader.candles({ coin, interval, startMs: baseMs - 60 * 60_000, endMs: clock.now });
    }
  }

  // Real loopback HTTP server + HttpUserVenue client (measures BOTH test-venue HTTP + svc-trade HttpUserVenue!)
  const httpStats = { s304: 0, delta: 0, full: 0, deltaBytes: 0, fullBytes: 0, sawDeltaHdr: 0 };
  const rawHandler = userVenueHandler(venue, { chainId: 84_532, deposit: null });
  const server = http.createServer((req, res) => {
    if (req.headers['x-venue-rows-delta']) httpStats.sawDeltaHdr++;
    const origWH = res.writeHead.bind(res);
    const origEnd = res.end.bind(res);
    let st = 0;
    let hdrs: Record<string, unknown> = {};
    Reflect.set(res, 'writeHead', (code: number, h?: Record<string, unknown>) => {
      st = code;
      hdrs = h ?? {};
      return Reflect.apply(origWH, res, [code, h]);
    });
    Reflect.set(res, 'end', (body?: string | Buffer) => {
      const len = body ? Buffer.byteLength(body) : 0;
      if (st === 304) httpStats.s304++;
      else if (hdrs['x-venue-rows-base']) {
        httpStats.delta++;
        httpStats.deltaBytes += len;
      } else {
        httpStats.full++;
        httpStats.fullBytes += len;
      }
      return Reflect.apply(origEnd, res, [body]);
    });
    rawHandler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const httpVenue = await HttpUserVenue.connect({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 5_000 });

  // Warm up JIT + caches
  await Promise.all([httpVenue.markets(null), httpVenue.perpetualPrices!(), httpVenue.spotNow!(), httpVenue.spotDays!()]);
  const deliver = (f: string) => {
    if (f.startsWith('SUB:')) {
      const sep = f.indexOf('|');
      const key = f.slice(4, sep);
      if (!sock.active.has(key)) return false;
      sock.raw(f.slice(sep + 1));
      return true;
    }
    sock.raw(f);
    return true;
  };
  for (let w = 0; w < 5; w++) {
    clock.now += 1_000;
    for (const f of perSec[w]!) deliver(f);
    Reflect.apply(Reflect.get(reader, 'tick'), reader, []);
  }

  // Start V8 CPU profiler ONLY for the measured loop!
  let session: Session | null = null;
  if (PROF_OUT) {
    session = new Session();
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
  }

  httpStats.s304 = httpStats.delta = httpStats.full = httpStats.deltaBytes = httpStats.fullBytes = httpStats.sawDeltaHdr = 0;
  bookEvents = 0;
  priceEvents = 0;
  tradeEvents = 0;
  let wsMsgs = 0;
  let httpCalls = 0;
  let wsCpuMs = 0;
  let httpCpuMs = 0;
  let marketHash = 0;
  let perpHash = 0;

  const t0 = cpuMs();
  const wall0 = performance.now();

  for (let s = 5; s < SIM_SECONDS; s++) {
    clock.now += 1_000;
    const w0 = cpuMs();
    for (const f of perSec[s]!) {
      if (deliver(f)) wsMsgs++;
    }
    Reflect.apply(Reflect.get(reader, 'tick'), reader, []);
    wsCpuMs += cpuMs() - w0;

    // Every 3s (= 20/min, matching live beta's 21/min!), call read-only endpoints through HttpUserVenue -> HTTP -> PracticeVenue!
    if (s % 3 === 0) {
      const h0 = cpuMs();
      const [m, pp, sn, sd] = await Promise.all([
        httpVenue.markets(null),
        httpVenue.perpetualPrices!(),
        httpVenue.spotNow!(),
        httpVenue.spotDays!(),
      ]);
      marketHash += m.value.length;
      perpHash += pp.value.length + sn.value.length + sd.value.length;
      httpCalls += 4;
      httpCpuMs += cpuMs() - h0;
    }
  }

  const finalCheck = await Promise.all([
    httpVenue.markets(null),
    httpVenue.perpetualPrices!(),
    httpVenue.spotNow!(),
    httpVenue.spotDays!(),
  ]);
  const digest = createHash('sha256')
    .update(JSON.stringify(finalCheck, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v)))
    .digest('hex')
    .slice(0, 16);

  const totalCpuMs = cpuMs() - t0;
  const wallMs = performance.now() - wall0;

  if (session && PROF_OUT) {
    const { profile } = await session.post('Profiler.stop');
    writeFileSync(PROF_OUT, JSON.stringify(profile));
    session.disconnect();
  }

  for (const stop of stopBooks) stop();
  server.close();
  reader.close();
  store.close();

  const measuredSecs = SIM_SECONDS - 5;
  console.log(
    JSON.stringify({
      label: LABEL,
      measuredSecs,
      wsMsgs,
      bookEvents,
      priceEvents,
      tradeEvents,
      httpCalls,
      httpStats,
      checksum: `${marketHash}:${perpHash}`,
      digest,
      totalCpuMs: Number(totalCpuMs.toFixed(1)),
      wsCpuMs: Number(wsCpuMs.toFixed(1)),
      httpCpuMs: Number(httpCpuMs.toFixed(1)),
      cpuSecPerSimMin: Number(((totalCpuMs / 1000) * (60 / measuredSecs)).toFixed(3)),
      wsCpuSecPerSimMin: Number(((wsCpuMs / 1000) * (60 / measuredSecs)).toFixed(3)),
      httpCpuSecPerSimMin: Number(((httpCpuMs / 1000) * (60 / measuredSecs)).toFixed(3)),
      wallMs: Number(wallMs.toFixed(1)),
    }),
  );
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
