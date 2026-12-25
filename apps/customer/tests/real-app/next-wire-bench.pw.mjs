// World: book, restart
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { localStackState, localTestDeviceState, STACK_PORTS, TEST_CHAIN_ID } from '../../../../tooling/scripts/local-test-facts.mjs';
import { practiceAccountsFile } from '../../../../tooling/scripts/local-test-venue.mjs';
import { bring, DESK, WAITING } from '../../../../tooling/beta/active-account.mjs';
import { DAY, HOUR, live, MINUTE, Past } from '../../../../tooling/beta/active-account-life.mjs';
import { COINS_HELD, LIVED_ROUTE, moneySteps, ROUND_TRIPS } from '../../../../tooling/beta/active-account-money.mjs';
import { test, expect } from './journey.mjs';
import { signIn, signUp } from './desk.mjs';
import { api, fromUnits, pause, restartService, ROOT, stopService, toUnits } from './stack.mjs';
import { installTestWallet, TEST_WALLET } from './test-wallet.mjs';
import { sameDecimal, venueInfo, venueRecord } from './venue.mjs';
import {
  accountShown,
  answer,
  cancel,
  closeAll,
  closeHalf,
  expectFront,
  fillTicket,
  openWallet,
  positionsShown,
  readyToTrade,
  review,
  send,
  sidesShown,
  theTrade,
  walletPress,
  windowsAway,
} from './next-front.mjs';
import { allow, button, openReview } from './next-phone.mjs';

const execFileAsync = promisify(execFile);

// Real-socket TCP wire-bytes & request-count baseline benchmark (Mac 1440x900 + Phone 393x852).
// Runs against a real minified production Customer bundle and our biggest 90-day seeded account on `practice-test`.
// Measures exact TCP socket bytes (HTTP headers, cookies, compressed bodies, WS permessage-deflate frames, WS headers).

const STATE = localStackState();
const CUSTOMER_PORT = STACK_PORTS.customer;
const UPSTREAM_HOST = `127.0.0.1:${CUSTOMER_PORT}`;
const UPSTREAM_ORIGIN = `http://${UPSTREAM_HOST}`;
// Must sit directly inside os.homedir() with no hidden (dot-prefixed) segments to satisfy checkCustomerDist().
const MIN_DIST = path.join(os.homedir(), 'wire-bench-customer-dist');
const SEED_WALLET_KEY = keccak256(toHex('intafaced wire-bench 5640 deterministic wallet v1'));
const SESSION_DURATION_MS = 600_000;
const DAYS = 90;

/**
 * The 20 coins that overlap between tooling/beta/active-account.mjs and tooling/scripts/local-test-real-market.mjs.
 * Base prices, szDecimals, maxLeverage and dex names match local-test-real-market.mjs so seeded stops, targets and
 * resting limit orders align cleanly with the live prices on boot.
 */
const OVERLAP_COINS = [
  ['BTC', 60_000, 5, 40, null],
  ['ETH', 3_000, 4, 25, null],
  ['SOL', 150, 2, 20, null],
  ['xyz:NVDA', 140, 3, 10, 'TEST stocks'],
  ['LINK', 20, 1, 10, null],
  ['SUI', 3.5, 1, 10, null],
  ['XRP', 2.1, 0, 10, null],
  ['DOGE', 0.2, 0, 10, null],
  ['AVAX', 30, 2, 10, null],
  ['AAVE', 250, 2, 10, null],
  ['UNI', 11, 1, 10, null],
  ['NEAR', 5, 1, 10, null],
  ['ADA', 0.7, 0, 10, null],
  ['DOT', 7, 1, 10, null],
  ['LTC', 90, 2, 10, null],
  ['BNB', 600, 3, 10, null],
  ['ENA', 0.9, 0, 10, null],
  ['WLD', 2.2, 1, 10, null],
  ['ONDO', 1.1, 0, 10, null],
  ['xyz:TSLA', 400, 3, 10, 'TEST stocks'],
];

/** Same 7 open positions as active-account.mjs, replacing HYPE (not in local-test-real-market.mjs) with XRP at matching notional. */
const BENCH_DESK = DESK.map((entry) => (entry.coin === 'HYPE' ? { ...entry, coin: 'XRP', size: 1200 } : entry));

/**
 * Builds a deterministic 90-day synthetic Past curve whose price at `until` equals `basePrice` exactly.
 * Zero phase shift at u=0 guarantees wave(until) === 0 while reaching +/-6.5% across recent days so every
 * DESK entry finds its target profit/loss without triggering stops on boot.
 */
function buildSyntheticPast(basePrice, szDecimals, until, salt) {
  const p1 = 17 + (salt % 7) * 2.1;
  const p2 = 4.3 + (salt % 5) * 0.9;
  const p3 = 113 + (salt % 9) * 11;
  const dir = salt % 2 === 0 ? 1 : -1;
  const priceAt = (t) => {
    const u = Math.max(0, (until - t) / HOUR);
    const wave = dir * (0.038 * Math.sin(u / p1) + 0.012 * Math.sin(u / p2) + 0.015 * Math.sin(u / p3));
    return basePrice * (1 + wave);
  };
  const makeBars = (ms, spanDays) => {
    const start = Math.floor((until - spanDays * DAY) / ms) * ms;
    const count = Math.round((until - start) / ms);
    const volume = String(Math.max(100 / basePrice, (1_500_000 / basePrice) * (ms / HOUR)));
    return Array.from({ length: count }, (_, i) => {
      const t = start + i * ms;
      const o = priceAt(t);
      const c = i === count - 1 ? basePrice : priceAt(t + ms);
      const h = Math.max(o, c) * 1.002;
      const l = Math.min(o, c) * 0.998;
      return [t, String(o), String(h), String(l), String(c), volume];
    });
  };
  const fundingStart = Math.floor((until - (DAYS + 6) * DAY) / HOUR) * HOUR;
  const fundingCount = Math.round((until - fundingStart) / HOUR);
  const funding = Array.from({ length: fundingCount }, (_, i) => [fundingStart + i * HOUR + 40, i % 3 === 0 ? '-0.00001' : '0.0000125']);
  return new Past(
    {
      candles: {
        '1h': makeBars(HOUR, DAYS + 6),
        '15m': makeBars(15 * MINUTE, 51),
        '5m': makeBars(5 * MINUTE, 18),
        '1m': makeBars(MINUTE, 4),
      },
      funding,
    },
    { szDecimals },
  );
}

/** Builds a real minified production Customer bundle into MIN_DIST and verifies minification on disk & over HTTP. */
async function buildAndServeMinifiedCustomer() {
  fs.rmSync(MIN_DIST, { recursive: true, force: true });
  fs.mkdirSync(MIN_DIST, { recursive: true });
  const viteBin = path.join(ROOT, 'apps', 'customer', 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) throw new Error(`vite binary missing at ${viteBin}`);

  const buildStart = Date.now();
  await execFileAsync(process.execPath, [viteBin, 'build', `--outDir=${MIN_DIST}`, '--emptyOutDir'], {
    cwd: path.join(ROOT, 'apps', 'customer'),
    timeout: 240_000,
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      LOCAL_STACK_FAST_FRONT: '0',
      LOCAL_STACK_PG_DURABLE: '1',
      INTAFACED_LOCAL_STACK_BUILD: '1',
      VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true',
    },
  });
  const buildMs = Date.now() - buildStart;

  const assetsDir = path.join(MIN_DIST, 'assets');
  const assetFiles = fs.readdirSync(assetsDir);
  const jsFiles = assetFiles.filter((name) => name.endsWith('.js'));
  expect(jsFiles.length, 'minified customer build emitted JS assets').toBeGreaterThan(0);

  let totalJsBytes = 0;
  let totalJsLines = 0;
  let totalCssBytes = 0;
  const jsStats = [];
  for (const name of assetFiles) {
    const file = path.join(assetsDir, name);
    const buf = fs.readFileSync(file);
    if (name.endsWith('.js')) {
      const lines = buf.toString('utf8').split('\n').length;
      totalJsBytes += buf.length;
      totalJsLines += lines;
      jsStats.push({ name, bytes: buf.length, lines, bytesPerLine: Math.round(buf.length / Math.max(1, lines)) });
    } else if (name.endsWith('.css')) {
      totalCssBytes += buf.length;
    }
  }
  const avgBytesPerLine = totalJsBytes / Math.max(1, totalJsLines);
  expect(
    avgBytesPerLine,
    `customer JS assets must be minified (got avg ${avgBytesPerLine.toFixed(1)} bytes/line across ${jsFiles.length} files)`,
  ).toBeGreaterThan(100);

  await restartService('customer', { LOCAL_STACK_CUSTOMER_DIST: MIN_DIST });

  // Verify the running customer server actually serves the minified build with Brotli compression.
  const htmlRes = await fetch(`${UPSTREAM_ORIGIN}/`, { headers: { 'accept-encoding': 'br, gzip' } });
  expect(htmlRes.status, 'customer index.html answers 200').toBe(200);
  const html = await htmlRes.text();
  expect(html, 'served index.html matches minified build').toBe(fs.readFileSync(path.join(MIN_DIST, 'index.html'), 'utf8'));
  const scriptMatch = /src="(\/assets\/[^"]+\.js)"/.exec(html);
  expect(scriptMatch, 'index.html references a built JS asset').not.toBeNull();
  const entryPath = scriptMatch[1];
  const rawEntry = await new Promise((resolve, reject) => {
    const req = http.get(`${UPSTREAM_ORIGIN}${entryPath}`, { headers: { 'accept-encoding': 'br, gzip' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          encoding: res.headers['content-encoding'] ?? 'none',
          wireBytes: Buffer.concat(chunks).length,
          body: Buffer.concat(chunks),
        }),
      );
    });
    req.on('error', reject);
  });
  expect(rawEntry.status, `served entry asset ${entryPath} returns 200`).toBe(200);
  const decoded =
    rawEntry.encoding === 'br'
      ? zlib.brotliDecompressSync(rawEntry.body)
      : rawEntry.encoding === 'gzip'
        ? zlib.gunzipSync(rawEntry.body)
        : rawEntry.body;
  const diskBytes = fs.readFileSync(path.join(MIN_DIST, entryPath.slice(1)));
  expect(decoded.equals(diskBytes), 'served JS bytes match minified build on disk').toBe(true);

  jsStats.sort((a, b) => b.bytes - a.bytes);
  console.log(
    'WIRE_BUILD_SUMMARY ' +
      JSON.stringify({
        buildMs,
        distDir: MIN_DIST,
        jsFileCount: jsFiles.length,
        totalJsBytes,
        totalCssBytes,
        avgBytesPerLine: Math.round(avgBytesPerLine),
        servedEntry: { path: entryPath, encoding: rawEntry.encoding, wireBytes: rawEntry.wireBytes, rawBytes: diskBytes.length },
        largestJs: jsStats.slice(0, 8),
      }),
  );
}

/** Seeds our full 90-day active account offline into practice-accounts.sqlite and boots trade on practice-test. */
async function seedActiveAccountOffline(owner, userId) {
  await stopService('test-venue');
  const accountsFile = practiceAccountsFile(STATE);
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${accountsFile}${suffix}`, { force: true });

  const fromPkg = (rel) => import(pathToFileURL(path.join(ROOT, 'packages', rel)).href);
  const [practice, money] = await Promise.all([fromPkg('venue-practice/dist/index.js'), fromPkg('ledger-client/dist/money.js')]);
  const modules = { ...practice, ...money };

  const until = Math.floor(Date.now() / MINUTE) * MINUTE;
  const from = until - DAYS * DAY;
  const coins = OVERLAP_COINS.map(([coin, , szDecimals, maxLeverage, dex]) => ({
    coin,
    dex,
    szDecimals,
    maxLeverage,
    onlyIsolated: false,
    marginTiers: [{ from: '0', maxLeverage }],
  }));
  const pasts = new Map(
    OVERLAP_COINS.map(([coin, basePrice, szDecimals], i) => [coin, buildSyntheticPast(basePrice, szDecimals, until, i + 1)]),
  );

  const friend = privateKeyToAccount(keccak256(toHex('intafaced wire-bench friend v1'))).address.toLowerCase();
  const people = [
    {
      address: friend,
      sent: [
        [24, 350],
        [6, 200],
      ],
    },
  ];
  const steps = moneySteps({ ...modules, pasts, from, until, people, held: COINS_HELD, trips: ROUND_TRIPS });

  const seedStart = Date.now();
  const store = new modules.PracticeStore(':memory:');
  const livedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-bench-lived-'));
  const lived = path.join(livedDir, 'lived.sqlite');
  let out;
  try {
    out = await live({
      modules,
      store,
      wallet: privateKeyToAccount(generatePrivateKey()),
      coins,
      pasts,
      from,
      until,
      seed: 7,
      start: '30000',
      goal: 35_000,
      desk: BENCH_DESK,
      waiting: WAITING,
      steps,
      deposit: LIVED_ROUTE,
      appEnv: 'test',
      chainId: TEST_CHAIN_ID,
    });
    expect(out.warnings, `live() warnings: ${out.warnings.join('; ')}`).toEqual([]);
    expect(out.venue.mine.positions.size, 'seeded 7 open positions').toBe(7);
    expect(out.venue.mine.coins.size, 'seeded 13 spot coins').toBe(13);
    expect(out.venue.mine.orders.size, 'seeded resting orders + exits').toBeGreaterThanOrEqual(4);
    await store.copyTo(lived);
    store.close();
    bring(modules, { lived, file: accountsFile, owner, user: userId });
  } finally {
    fs.rmSync(livedDir, { recursive: true, force: true });
  }
  const seedMs = Date.now() - seedStart;

  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'practice-test' });

  // Wait until /api/v1/venue/tickers returns priced markets.
  await expect
    .poll(
      async () => {
        try {
          const res = await fetch(`${UPSTREAM_ORIGIN}/api/v1/venue/tickers`, { signal: AbortSignal.timeout(5_000) });
          if (res.status !== 200) return 0;
          const body = await res.json();
          const rows = body?.value && typeof body.value === 'object' ? Object.values(body.value) : [];
          return rows.filter((t) => Number.isFinite(Number.parseFloat(t?.last))).length;
        } catch {
          return 0;
        }
      },
      { timeout: 90_000, intervals: [1_000], message: 'practice-test venue tickers return priced markets' },
    )
    .toBeGreaterThanOrEqual(10);

  const info = await venueInfo();
  const [livePositions, liveOrders, liveSummary, liveBalances] = await Promise.all([
    venueRecord(owner, '/positions'),
    venueRecord(owner, '/open-orders'),
    venueRecord(owner, '/account-summary'),
    venueRecord(owner, '/balances'),
  ]);
  expect(livePositions.value.length, 'practice-test loaded all 7 open positions').toBe(7);

  console.log(
    'WIRE_SEED_SUMMARY ' +
      JSON.stringify({
        seedMs,
        owner,
        chainId: info.chainId,
        venueId: info.id,
        actionsSent: out.sent,
        actionsRefused: out.refused,
        seededWorth: Number(out.worth.toFixed(2)),
        liveEquity: liveSummary.value.equity,
        liveFree: liveSummary.value.free,
        livePositions: livePositions.value.length,
        liveOpenOrders: liveOrders.value.length,
        liveBalances: liveBalances.value.length,
      }),
  );
  return info;
}

// ── Real-Socket TCP Byte-Counting HTTP + WebSocket Proxy ──

const WS_OPCODES = { 0: 'cont', 1: 'text', 2: 'binary', 8: 'close', 9: 'ping', 10: 'pong' };

function createWsFrameParser(onFrame) {
  let buf = Buffer.alloc(0);
  return {
    push(chunk) {
      if (!chunk || chunk.length === 0) return;
      buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const b0 = buf[0];
        const b1 = buf[1];
        const rsv1 = (b0 & 0x40) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          const big = buf.readBigUInt64BE(2);
          if (big > 100_000_000n) {
            buf = Buffer.alloc(0);
            return;
          }
          len = Number(big);
          offset = 10;
        }
        const total = offset + (masked ? 4 : 0) + len;
        if (buf.length < total) return;
        onFrame({ opcode, rsv1, payloadBytes: len, wireBytes: total });
        buf = buf.subarray(total);
      }
    },
  };
}

function classifyUrl(rawUrl) {
  let pathname = rawUrl;
  let searchParams = null;
  try {
    const parsed = new URL(rawUrl, 'http://proxy.invalid');
    pathname = parsed.pathname;
    searchParams = parsed.searchParams;
  } catch {
    /* keep raw pathname */
  }
  let category = 'static';
  if (/\.(woff2?|ttf|otf)$/i.test(pathname)) category = 'fonts';
  else if (pathname.startsWith('/coins/')) category = 'coins';
  else if (pathname.startsWith('/api/')) category = 'api';

  let key = pathname;
  if (pathname === '/api/v1/venue/candles' && searchParams?.get('interval')) {
    key = `${pathname}?interval=${searchParams.get('interval')}`;
  } else if (pathname === '/api/v1/venue/batch' && searchParams?.get('asks')) {
    const asks = searchParams.get('asks').split(',').length;
    key = `${pathname}(${asks} asks)`;
  }
  return { category, key };
}

function headerWireBytes(firstLine, rawHeaders) {
  let bytes = Buffer.byteLength(firstLine) + 2;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    bytes += Buffer.byteLength(rawHeaders[i]) + 2 + Buffer.byteLength(rawHeaders[i + 1]) + 2;
  }
  return bytes + 2;
}

// Only fixed route names reach the log. Never print an ask, an input, a validator or an answer.
const togetherRoutes = new Set(
  `account-history account-mode account-summary adl-disclosure agent-accounts agents arrivals balances best-prices book builder-fees
  candles convert/history convert/pairs deleverages departures deposit-routes deposits eligible-instruments fee-tier fees fills
  funding-history funding-payments gated-list insurance-fund isolated-margin leverage liquidation liquidation-alerts liquidations
  market-margin market-states markets orders orders/by-client-id orders/history orders/open orders/record own-moves position-mode
  positions protection-agent protections risk-limits scheduled-cancel session settlements spot-agent spot-orders staking staking-account
  statements status sub-accounts tickers trades vault-holdings vaults withdrawals withdrawal-terms
  accountControls.getState accountCopy.books accountCopy.get accountLook.books bots.recurring.list entryExits.list riskAlerts.list
  venueOrderLabels.list venueOwnActions.list venueReview.positions`.split(/\s+/),
);

// Logical sizes of the uncompressed JSON, separate from the socket counters. A 304 has a piece but no body.
function countTogether(stats, rawUrl, encoding, chunks) {
  try {
    const asks = new URL(rawUrl, UPSTREAM_ORIGIN).searchParams.getAll('ask');
    const bytes = Buffer.concat(chunks);
    const decode = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync, deflate: zlib.inflateSync }[encoding];
    const { answers } = JSON.parse((decode ? decode(bytes) : bytes).toString('utf8'));
    if (!Array.isArray(answers) || answers.length !== asks.length) throw new Error('Incomplete batch');
    for (const [i, answer] of answers.entries()) {
      const path = asks[i].split('?')[0].replace(/^\/api\/(?:v1\/venue|trade\/trpc)\//, '');
      const route = togetherRoutes.has(path) ? path : 'other';
      const row = stats.routes.get(route) ?? { count: 0, notModified: 0, bodyBytes: 0, pieceBytes: 0, missing: 0 };
      row.count += 1;
      if (answer === null) row.missing += 1;
      if (answer?.status === 304) row.notModified += 1;
      if (answer?.body !== undefined) row.bodyBytes += Buffer.byteLength(JSON.stringify(answer.body));
      row.pieceBytes += Buffer.byteLength(JSON.stringify(answer));
      stats.routes.set(route, row);
    }
  } catch {
    stats.unreadableBatches += 1;
  }
}

async function startWireProxy() {
  const upstreamAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
  const liveSockets = new Set();
  let closedBytesRead = 0;
  let closedBytesWritten = 0;

  const totalTcpSent = () => {
    let sum = closedBytesRead;
    for (const sock of liveSockets) sum += sock.bytesRead;
    return sum;
  };
  const totalTcpRecv = () => {
    let sum = closedBytesWritten;
    for (const sock of liveSockets) sum += sock.bytesWritten;
    return sum;
  };

  let phase = null;
  const freshPhase = () => ({
    startedAt: Date.now(),
    baseSent: totalTcpSent(),
    baseRecv: totalTcpRecv(),
    http: {
      total: 0,
      static: 0,
      api: 0,
      coins: 0,
      fonts: 0,
    },
    categories: {
      static: { count: 0, wireBytes: 0 },
      api: { count: 0, wireBytes: 0 },
      coins: { count: 0, wireBytes: 0 },
      fonts: { count: 0, wireBytes: 0 },
    },
    endpoints: new Map(),
    ws: {
      connectionsOpened: 0,
      deflateNegotiated: 0,
      framesSent: 0,
      framesRecv: 0,
      compressedFramesSent: 0,
      compressedFramesRecv: 0,
      tcpSentBytes: 0,
      tcpRecvBytes: 0,
      opcodesSent: {},
      opcodesRecv: {},
    },
  });
  phase = freshPhase();

  const recordHttp = ({ method, rawUrl, status, encoding, reqBytes, resBytes }) => {
    const p = phase;
    const { category, key } = classifyUrl(rawUrl);
    const wireBytes = reqBytes + resBytes;
    p.http.total += 1;
    p.http[category] += 1;
    p.categories[category].count += 1;
    p.categories[category].wireBytes += wireBytes;
    const epKey = `${method} ${key}`;
    let ep = p.endpoints.get(epKey);
    if (!ep) {
      ep = { endpoint: epKey, category, count: 0, wireBytes: 0, reqBytes: 0, resBytes: 0, statuses: new Set(), encodings: new Set() };
      p.endpoints.set(epKey, ep);
    }
    ep.count += 1;
    ep.wireBytes += wireBytes;
    ep.reqBytes += reqBytes;
    ep.resBytes += resBytes;
    ep.statuses.add(status);
    ep.encodings.add(encoding || 'none');
  };

  const server = http.createServer((req, res) => {
    const reqHeaderBytes = headerWireBytes(`${req.method} ${req.url} HTTP/${req.httpVersion}`, req.rawHeaders);
    let reqBodyBytes = 0;
    const reqHeaders = {};
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = req.rawHeaders[i + 1];
      const lk = k.toLowerCase();
      if (lk === 'connection' || lk === 'keep-alive' || lk === 'transfer-encoding') continue;
      if (reqHeaders[k] === undefined) reqHeaders[k] = v;
      else if (Array.isArray(reqHeaders[k])) reqHeaders[k].push(v);
      else reqHeaders[k] = [reqHeaders[k], v];
    }

    const up = http.request(
      { host: '127.0.0.1', port: CUSTOMER_PORT, method: req.method, path: req.url, headers: reqHeaders, agent: upstreamAgent },
      (ur) => {
        const status = ur.statusCode ?? 502;
        const resHeaderBytes = headerWireBytes(`HTTP/${ur.httpVersion} ${status} ${ur.statusMessage ?? ''}`, ur.rawHeaders);
        const resHeaders = {};
        let encoding = 'none';
        for (let i = 0; i < ur.rawHeaders.length; i += 2) {
          const k = ur.rawHeaders[i];
          const v = ur.rawHeaders[i + 1];
          const lk = k.toLowerCase();
          if (lk === 'transfer-encoding' || lk === 'connection' || lk === 'keep-alive') continue;
          if (lk === 'content-encoding') encoding = v;
          if (resHeaders[k] === undefined) resHeaders[k] = v;
          else if (Array.isArray(resHeaders[k])) resHeaders[k].push(v);
          else resHeaders[k] = [resHeaders[k], v];
        }
        const together = status === 200 && req.url.startsWith('/api/v1/together?') ? phase.together : null;
        const chunks = together ? [] : null;
        let resBodyBytes = 0;
        let recorded = false;
        const finish = () => {
          if (recorded) return;
          recorded = true;
          recordHttp({
            method: req.method,
            rawUrl: req.url,
            status,
            encoding,
            reqBytes: reqHeaderBytes + reqBodyBytes,
            resBytes: resHeaderBytes + resBodyBytes,
          });
        };
        ur.on('data', (chunk) => {
          resBodyBytes += chunk.length;
          chunks?.push(chunk);
        });
        ur.on('end', () => {
          finish();
          if (together) countTogether(together, req.url, encoding, chunks);
        });
        ur.on('close', finish);
        if (!res.headersSent) res.writeHead(status, resHeaders);
        ur.pipe(res);
      },
    );

    up.on('error', () => {
      if (!res.headersSent) {
        const body = JSON.stringify({ error: 'proxy_upstream_error' });
        res.writeHead(502, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
        res.end(body);
      } else {
        res.destroy();
      }
    });
    req.on('data', (chunk) => {
      reqBodyBytes += chunk.length;
    });
    res.on('close', () => {
      if (!res.writableEnded) up.destroy();
    });
    req.pipe(up);
  });

  server.on('connection', (sock) => {
    liveSockets.add(sock);
    sock.on('close', () => {
      closedBytesRead += sock.bytesRead;
      closedBytesWritten += sock.bytesWritten;
      liveSockets.delete(sock);
    });
  });

  server.on('upgrade', (req, clientSocket, head) => {
    const upSocket = net.connect({ host: '127.0.0.1', port: CUSTOMER_PORT });
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = req.rawHeaders[i + 1];
      lines.push(`${k}: ${v}`);
    }
    const upgradeReq = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`);

    const onFrame = (dir) => (frame) => {
      const ws = phase.ws;
      const opName = WS_OPCODES[frame.opcode] ?? `op_${frame.opcode}`;
      if (dir === 'sent') {
        ws.framesSent += 1;
        if (frame.rsv1) ws.compressedFramesSent += 1;
        ws.opcodesSent[opName] = (ws.opcodesSent[opName] ?? 0) + 1;
      } else {
        ws.framesRecv += 1;
        if (frame.rsv1) ws.compressedFramesRecv += 1;
        ws.opcodesRecv[opName] = (ws.opcodesRecv[opName] ?? 0) + 1;
      }
    };
    const sentParser = createWsFrameParser(onFrame('sent'));
    const recvParser = createWsFrameParser(onFrame('recv'));

    let headerBuf = Buffer.alloc(0);
    let upgraded = false;

    const onUpData = (chunk) => {
      if (upgraded) {
        phase.ws.tcpRecvBytes += chunk.length;
        recvParser.push(chunk);
        return;
      }
      headerBuf = headerBuf.length === 0 ? chunk : Buffer.concat([headerBuf, chunk]);
      const idx = headerBuf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      const headPart = headerBuf.subarray(0, idx + 4);
      const rest = headerBuf.subarray(idx + 4);
      headerBuf = Buffer.alloc(0);
      const headText = headPart.toString('latin1');
      clientSocket.write(headPart);
      if (!/^HTTP\/1\.[01]\s+101\b/.test(headText)) {
        if (rest.length) clientSocket.write(rest);
        upSocket.pipe(clientSocket);
        return;
      }
      upgraded = true;
      phase.ws.connectionsOpened += 1;
      if (/sec-websocket-extensions:[^\r\n]*permessage-deflate/i.test(headText)) phase.ws.deflateNegotiated += 1;
      if (rest.length) {
        phase.ws.tcpRecvBytes += rest.length;
        recvParser.push(rest);
        clientSocket.write(rest);
      }
      if (head.length) {
        phase.ws.tcpSentBytes += head.length;
        sentParser.push(head);
        upSocket.write(head);
      }
      clientSocket.on('data', (c) => {
        phase.ws.tcpSentBytes += c.length;
        sentParser.push(c);
      });
      clientSocket.pipe(upSocket);
      upSocket.pipe(clientSocket);
    };

    upSocket.on('connect', () => {
      upSocket.write(upgradeReq);
    });
    upSocket.on('data', onUpData);
    upSocket.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upSocket.destroy());
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    host: `127.0.0.1:${server.address().port}`,
    reset(session) {
      phase = freshPhase();
      if (session) phase.together = { session, routes: new Map(), unreadableBatches: 0 };
    },
    capture() {
      const p = phase;
      const durationMs = Date.now() - p.startedAt;
      const tcpSentBytes = totalTcpSent() - p.baseSent;
      const tcpRecvBytes = totalTcpRecv() - p.baseRecv;
      if (p.together) {
        const { session, routes, unreadableBatches } = p.together;
        const rows = [...routes]
          .sort((a, b) => b[1].pieceBytes - a[1].pieceBytes)
          .map(([route, r]) => [route, r.count, r.notModified, r.notModified / r.count, r.bodyBytes, r.pieceBytes, r.missing]);
        console.log(
          'WIRE_TOGETHER_JSON ' +
            JSON.stringify({
              session,
              unreadableBatches,
              columns: ['route', 'count', '304', '304Ratio', 'uncompressedBodyBytes', 'uncompressedPieceBytes', 'missing'],
              rows,
            }),
        );
      }
      const allEndpoints = [...p.endpoints.values()].map((ep) => ({
        endpoint: ep.endpoint,
        category: ep.category,
        count: ep.count,
        wireBytes: ep.wireBytes,
        avgBytes: Math.round(ep.wireBytes / Math.max(1, ep.count)),
        status: [...ep.statuses].sort((a, b) => a - b),
        contentEncoding: [...ep.encodings].sort(),
      }));
      const topByWireBytes = [...allEndpoints].sort((a, b) => b.wireBytes - a.wireBytes).slice(0, 15);
      const topByRequestCount = [...allEndpoints].sort((a, b) => b.count - a.count || b.wireBytes - a.wireBytes).slice(0, 15);
      return {
        durationMs,
        tcpSentBytes,
        tcpRecvBytes,
        tcpTotalBytes: tcpSentBytes + tcpRecvBytes,
        httpRequests: { ...p.http },
        httpCategories: {
          static: { ...p.categories.static },
          api: { ...p.categories.api },
          coins: { ...p.categories.coins },
          fonts: { ...p.categories.fonts },
        },
        wsFramesSent: p.ws.framesSent,
        wsFramesRecv: p.ws.framesRecv,
        wsTcpSentBytes: p.ws.tcpSentBytes,
        wsTcpRecvBytes: p.ws.tcpRecvBytes,
        ws: {
          connectionsOpened: p.ws.connectionsOpened,
          deflateNegotiated: p.ws.deflateNegotiated,
          compressedFramesSent: p.ws.compressedFramesSent,
          compressedFramesRecv: p.ws.compressedFramesRecv,
          opcodesSent: { ...p.ws.opcodesSent },
          opcodesRecv: { ...p.ws.opcodesRecv },
        },
        topByWireBytes,
        topByRequestCount,
      };
    },
    snapshot(name, extra = {}, measured = this.capture()) {
      const result = { phase: name, ...measured, ...extra };
      console.log('WIRE_SCOREBOARD ' + JSON.stringify(result));
      return result;
    },
    async close() {
      for (const sock of liveSockets) sock.destroy();
      upstreamAgent.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

// ── UI Helpers (Mac & Phone) ──

async function freshAuthCookies(browser, listed) {
  const ctx = await browser.newContext({ baseURL: UPSTREAM_ORIGIN, storageState: localTestDeviceState() });
  try {
    const page = await ctx.newPage();
    await signIn(page, listed, '/verification');
    const cookies = await ctx.cookies();
    expect(
      cookies.some((c) => c.name === 'ifc_rt'),
      'auth session cookie obtained',
    ).toBe(true);
    return cookies;
  } finally {
    await ctx.close();
  }
}

async function prepareBenchContext(browser, { viewport, authCookies, privateKey, chainId, phone = false }) {
  const ctx = await browser.newContext({
    baseURL: UPSTREAM_ORIGIN,
    viewport,
    storageState: localTestDeviceState(),
    ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 3 } : {}),
  });
  await ctx.addCookies(authCookies);
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  // Keep one line per failure, without error messages, request bodies, query strings or wallet data.
  const reported = new Set();
  const report = (failure) => {
    if (reported.has(failure) || reported.size >= 10) return;
    reported.add(failure);
    console.warn(`[wire-bench] ${phone ? 'Phone' : 'Mac'} ${failure}`);
  };
  page.on('pageerror', (error) => {
    const where = error.stack?.match(/:(\d+:\d+)\)?$/m)?.[1];
    report(`pageerror ${error.name} at ${where ?? 'unknown location'}`);
  });
  page.on('response', (response) => {
    if (response.request().method() !== 'POST' || response.ok()) return;
    const { pathname } = new URL(response.url());
    const route =
      /^\/api\/(?:v1\/venue\/(?:session\/start|protection-agent\/prepare|prepare|submit)|protocol\/trpc\/venueWallet\.(?:challenge|open))$/;
    report(`POST ${route.test(pathname) ? pathname : 'other'} returned ${response.status()}`);
  });
  const wallet = await installTestWallet(page, { privateKey, chainId });
  // Pre-authorise the TEST wallet in Node and remember its rdns in sessionStorage before any proxy traffic,
  // so Cold Open loads with a 100% empty HTTP cache while auto-connecting the user's wallet just like a real returning session.
  await page.evaluate(() => window.__testWalletAuthorised(true));
  await page.addInitScript((rdns) => {
    try {
      sessionStorage.setItem('if.web3.wallet', rdns);
    } catch {
      /* ignore */
    }
  }, TEST_WALLET.rdns);
  return { ctx, page, wallet };
}

// The TEST wallet holds only this practice account. Its headline includes the spot coins,
// while /account-summary counts futures equity (already including open profit) alone.
async function venueTotals(recordVenue) {
  const [summary, balances, markets] = await Promise.all([
    recordVenue('/account-summary'),
    recordVenue('/balances'),
    recordVenue('/markets'),
  ]);
  const unit = toUnits('1');
  let total = toUnits(summary.equity);
  for (const row of balances) {
    if (row.asset === summary.asset || toUnits(row.total) === 0n) continue;
    const mark = markets.find((m) => m.symbol === `${row.asset}-USDC`)?.mark;
    if (!mark?.known || toUnits(mark.value) <= 0n) throw new Error(`No spot mark for ${row.asset}`);
    // Round the value of each positive holding half up at the venue's 18 decimal places.
    total += (toUnits(row.total) * toUnits(mark.value) + unit / 2n) / unit;
  }
  return { equity: summary.equity, total: fromUnits(total) };
}

function positiveCash(text) {
  if (!/^\$\d{1,3}(?:,\d{3})*\.\d{2}$/.test(text)) return null;
  const value = toUnits(text.slice(1).replaceAll(',', ''));
  return value > 0n ? value : null;
}

// Match the full <data> amounts, including the separate futures row. The shared readers
// also verify that the visible digits agree with them. Re-read both sides on every attempt.
async function checkDeskEquity(page, recordVenue, tag) {
  let sample;
  const mismatch = async () => {
    const [top, sides, summary, footer] = await Promise.all([
      accountShown(page),
      sidesShown(page),
      venueTotals(recordVenue),
      page.locator('footer.foot').innerText(),
    ]);
    const shown = { equity: sides.futures, total: top.equity };
    const live = footer.includes('Live prices');
    const matches =
      shown.equity !== null &&
      toUnits(shown.equity) >= toUnits('0.005') &&
      sameDecimal(shown.equity, summary.equity) &&
      shown.total !== null &&
      sameDecimal(shown.total, summary.total);
    sample = { ...shown, live, matches };
    return live && matches ? null : { shown, summary, live };
  };
  await expect.poll(mismatch, { timeout: 30_000, message: `Mac Desk matches the exchange at ${tag}` }).toBeNull();
  return sample;
}

async function waitMacHomeLive(page) {
  await expectFront(page, 'next');
  // Fallback if wallet did not auto-connect immediately.
  const openBtn = walletPress(page);
  const heroFig = page.locator('.hero-sum strong');
  await expect
    .poll(
      async () => {
        const text = (await heroFig.textContent().catch(() => '')) ?? '';
        if (positiveCash(text.trim())) return text.trim();
        if (await openBtn.isVisible().catch(() => false)) await openWallet(page).catch(() => {});
        return null;
      },
      { timeout: 60_000, intervals: [500], message: 'Mac Home displays live equity with $ and cents' },
    )
    .not.toBeNull();
  await expect(page.locator('.home .have, .home .item, .home .tile').first(), 'Mac Home tiles/holdings visible').toBeVisible({
    timeout: 30_000,
  });
  return (await heroFig.innerText()).trim();
}

async function waitPhoneHomeLive(page) {
  await expectFront(page, 'next');
  await expect(page.locator('html')).toHaveAttribute('data-phone', '');
  const openBtn = walletPress(page);
  let equity = null;
  await expect
    .poll(
      async () => {
        equity = await phoneHeadline(page);
        if (positiveCash(equity)) return equity;
        if (await openBtn.isVisible()) await openWallet(page, 'tap');
        return null;
      },
      {
        timeout: 60_000,
        intervals: [500],
        message: 'Phone Home displays live equity with $ and cents',
      },
    )
    .not.toBeNull();
  return equity;
}

async function phoneHeadline(page) {
  return page
    .locator('.t-fig')
    .first()
    .evaluateAll(([figure]) => {
      const roll = figure?.querySelector('[role="img"]');
      return (roll?.getAttribute('aria-label') ?? figure?.textContent ?? '').trim();
    });
}

// Home can show just the trading account until all holdings have been read.
// Compare its labelled figure to the cent, rounded half up, without a floating-point tolerance.
async function checkPhoneEquity(page, recordVenue, tag) {
  let sample;
  const mismatch = async () => {
    const [heading, shown, summary] = await Promise.all([
      page.locator('.t-head h1').innerText(),
      phoneHeadline(page),
      venueTotals(recordVenue),
    ]);
    const expected = heading === 'In your trading account' ? summary.equity : summary.total;
    const cent = toUnits('0.01');
    const cents = (toUnits(expected) + cent / 2n) / cent;
    const matches =
      /^(Everything you have|What could be read|In your trading account)$/.test(heading) && positiveCash(shown) === cents * cent;
    sample = { heading, equity: shown, matches };
    return matches ? null : { heading, shown, summary };
  };
  await expect.poll(mismatch, { timeout: 30_000, message: `Phone Home matches the exchange at ${tag}` }).toBeNull();
  return sample;
}

async function waitDeskLive(page) {
  await expectFront(page, 'next');
  await expect(page.locator('.depth.asks .level').first(), 'Desk orderbook asks visible').toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.depth.bids .level').first(), 'Desk orderbook bids visible').toBeVisible({ timeout: 45_000 });
  await expect(page.locator('footer.foot'), 'Desk shows Live prices').toContainText('Live prices', { timeout: 45_000 });
}

async function switchDeskMarket(page, market) {
  await windowsAway(page);
  const shown = page.locator('section.strip button b:visible').first();
  if ((await shown.innerText({ timeout: 20_000 })) !== market) {
    // Enter runs the highest ranked command, which can be a holding or a spot market.
    const symbol = market.split('-')[0];
    await shown.click();
    await page.locator('.inksearch').getByRole('combobox').fill(symbol);
    const future = page
      .locator('.inkbody .k-row[data-is="market"]')
      .filter({ has: page.locator('.k-title', { hasText: new RegExp(`^${symbol}$`) }) })
      .filter({ has: page.locator('.k-note', { hasText: /\bfuture$/ }) });
    await future.click({ timeout: 20_000 });
  }
  await expect(page.getByRole('form', { name: `Order for ${market}`, exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(shown).toHaveText(market, { timeout: 20_000 });
  await expect(page.locator('.depth.asks .level').first()).toBeVisible({ timeout: 20_000 });
}

/** Wall-clock dwell window required by the real-time wire benchmark (post-open settle, room dwell, 10-min sessions). */
async function dwell(ms) {
  if (ms <= 0) return;
  await pause(ms);
}

async function closePhoneSheets(page) {
  for (let i = 0; i < 6; i += 1) {
    const closeBtn = page.getByRole('button', { name: 'Close this page', exact: true }).last();
    if (!(await closeBtn.isVisible().catch(() => false))) break;
    await closeBtn.tap({ timeout: 5_000 }).catch(() => closeBtn.click({ timeout: 5_000 }).catch(() => {}));
    await dwell(450);
  }
  await expect(page.locator('.sh.on')).toHaveCount(0);
}

async function tapPhoneRoom(page, name) {
  await closePhoneSheets(page);
  const nav = page.getByRole('navigation', { name: 'Rooms' });
  const room = button(nav, name);
  await room.tap({ timeout: 15_000 });
  await expect(room).toHaveAttribute('aria-current', 'page', { timeout: 15_000 });
}

async function selectPhoneCoin(page, symbol) {
  const region = page.getByRole('region', { name: 'Markets', exact: true });
  await expect(region).toBeVisible({ timeout: 20_000 });
  // The name Bitcoin also starts Bitcoin Cash. The subtitle starts with the actual ticker.
  const rows = region.locator('button.ln-row');
  const row = rows.filter({ has: page.locator('.ln small', { hasText: new RegExp(`^${symbol}(?:,|$)`) }) });
  await expect(rows.first()).toBeVisible({ timeout: 20_000 });
  // Markets appends another 40 rows as the end scrolls into view.
  while (!(await row.count()) && (await region.locator('.list-end').count())) {
    const before = await rows.count();
    await rows.last().scrollIntoViewIfNeeded();
    await expect.poll(() => rows.count(), { timeout: 5_000 }).toBeGreaterThan(before);
  }
  await row.tap({ timeout: 20_000 });
  const sheet = page.locator('.sh.on[data-page="coin"]:not(.under)');
  // The old sheet says "BTC, coin". The new one names the price contract, "BTC perpetual".
  await expect(sheet.locator('.c-name small')).toHaveText(new RegExp(`^${symbol}(?:, coin| perpetual)(?:\\s|$)`), { timeout: 20_000 });
  await expect(sheet.locator('.c-now')).toBeVisible({ timeout: 20_000 });
  return sheet;
}

async function openPhoneCoin(page, symbol) {
  await tapPhoneRoom(page, 'Markets');
  return selectPhoneCoin(page, symbol);
}

async function selectSpan(sheet, name) {
  const tab = sheet.getByRole('tablist', { name: 'How far back' }).getByRole('tab', { name, exact: true });
  await tab.tap();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

async function sleepUntil(deadlineMs) {
  const left = deadlineMs - Date.now();
  if (left > 0) await dwell(left);
}

async function tryStep(log, label, fn) {
  try {
    await fn();
    log.completed.push(label);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
    log.failed.push({ label, error: msg });
    console.warn(`[wire-bench] step "${label}" failed: ${msg}`);
    return false;
  }
}

function sumTour(phases) {
  const sum = (k) => phases.reduce((acc, p) => acc + (p[k] ?? 0), 0);
  return {
    durationMs: sum('durationMs'),
    tcpSentBytes: sum('tcpSentBytes'),
    tcpRecvBytes: sum('tcpRecvBytes'),
    tcpTotalBytes: sum('tcpTotalBytes'),
    httpRequests: {
      total: phases.reduce((a, p) => a + p.httpRequests.total, 0),
      static: phases.reduce((a, p) => a + p.httpRequests.static, 0),
      api: phases.reduce((a, p) => a + p.httpRequests.api, 0),
      coins: phases.reduce((a, p) => a + p.httpRequests.coins, 0),
      fonts: phases.reduce((a, p) => a + p.httpRequests.fonts, 0),
    },
    wsFramesSent: sum('wsFramesSent'),
    wsFramesRecv: sum('wsFramesRecv'),
    wsTcpSentBytes: sum('wsTcpSentBytes'),
    wsTcpRecvBytes: sum('wsTcpRecvBytes'),
  };
}

// ── Suite Setup & Teardown ──

let benchState = null;
let proxy = null;

test.describe.configure({ mode: 'default' });

// The wallet challenge includes location.origin in its body. Route the socket through the counter
// while keeping the real Customer origin, including for WebSockets and each fresh device sign-in.
test.use({
  launchOptions: async ({ launchOptions }, use) => {
    proxy = await startWireProxy();
    try {
      await use({ ...launchOptions, args: [...(launchOptions.args ?? []), `--host-resolver-rules=MAP ${UPSTREAM_HOST} ${proxy.host}`] });
    } finally {
      await proxy.close();
      proxy = null;
    }
  },
});

test.beforeAll(async ({ browser }) => {
  test.setTimeout(420_000);
  await buildAndServeMinifiedCustomer();

  let listed;
  let userId;
  const signupPage = await browser.newPage();
  try {
    listed = await signUp(signupPage, 'wirebench', { landing: '/verification' });
    userId = (await api(listed)).userId;
  } finally {
    await signupPage.close();
  }

  const walletAccount = privateKeyToAccount(SEED_WALLET_KEY);
  const owner = walletAccount.address.toLowerCase();
  const venue = await seedActiveAccountOffline(owner, userId);

  // One-time setup: link the seeded wallet to the signed-up user account and grant trading/fee permissions
  // on UPSTREAM_ORIGIN so our clean Cold Open contexts behave like a real returning active trader.
  // Use the same TEST proof lifetime as next-hl.mjs. The default 60s expires before minute 3,
  // so protection-agent/prepare refuses the stop permission before the wallet can sign it.
  await restartService('protocol', { LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS: '3600' });
  const linkCtx = await browser.newContext({ baseURL: UPSTREAM_ORIGIN, storageState: localTestDeviceState() });
  try {
    const linkPage = await linkCtx.newPage();
    linkPage.setDefaultTimeout(30_000);
    await installTestWallet(linkPage, { privateKey: SEED_WALLET_KEY, chainId: venue.chainId });
    await signIn(linkPage, listed, '/verification');
    await linkPage.goto('/trade/futures');
    await expectFront(linkPage, 'next');
    await expect(linkPage.locator('.orderAction button[data-fresh]'))
      .toHaveCount(0, { timeout: 10_000 })
      .catch(() => {});
    await dwell(600);
    await readyToTrade(linkPage);
  } finally {
    await linkCtx.close();
  }

  benchState = { listed, userId, owner, privateKey: SEED_WALLET_KEY, chainId: venue.chainId };
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  fs.rmSync(path.join(STATE, 'customer-dist.json'), { force: true });
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'off' }).catch(() => {});
  await restartService('protocol');
  await restartService('customer').catch(() => {});
  fs.rmSync(MIN_DIST, { recursive: true, force: true });
});

// ── Benchmark ──

test('wire-bytes and request-count baseline across Mac (1440x900) and Phone (393x852)', async ({ browser }) => {
  test.setTimeout(2_100_000);
  const { listed, owner, privateKey, chainId } = benchState;
  const scoreboard = {};
  const recordVenue = async (p) => (await venueRecord(owner, p)).value;
  const ltcLong = async (size) =>
    (await recordVenue('/positions')).some((p) => p.symbol === 'LTC-PERP' && p.side === 'long' && sameDecimal(p.size, size));

  // ══════════════════════════════════════════════════════════════════════════
  // PART 1: MAC (1440×900)
  // ══════════════════════════════════════════════════════════════════════════
  const macAuthCookies = await freshAuthCookies(browser, listed);
  const mac = await prepareBenchContext(browser, {
    viewport: { width: 1440, height: 900 },
    authCookies: macAuthCookies,
    privateKey,
    chainId,
  });
  const macPage = mac.page;

  try {
    // 1. Mac Cold Open Home (empty cache -> /home -> live equity + 5s post-open settle for Times.wake() & ahead('desk'))
    proxy.reset();
    await macPage.goto('/home');
    const macColdEquity = await waitMacHomeLive(macPage);
    await dwell(5_000);
    scoreboard.mac_cold_open_home = proxy.snapshot('mac_cold_open_home', { equityShown: macColdEquity });
    expect(scoreboard.mac_cold_open_home.httpRequests.static, 'Cold open passed through the wire counter').toBeGreaterThan(0);

    // 2. Mac Warm Reload Home (cache warm -> reload -> live + 3s)
    proxy.reset();
    await macPage.reload();
    const macWarmEquity = await waitMacHomeLive(macPage);
    await dwell(3_000);
    scoreboard.mac_warm_reload_home = proxy.snapshot('mac_warm_reload_home', { equityShown: macWarmEquity });

    // 3. Mac Per-Screen Tour (Markets -> Desk -> Money -> Activity -> Account, 5s each)
    proxy.reset();
    await macPage.getByRole('tab', { name: 'Markets', exact: true }).click({ timeout: 20_000 });
    await expect(macPage.getByRole('listbox', { name: 'Markets' }).or(macPage.locator('.markets')).first()).toBeVisible({
      timeout: 30_000,
    });
    await dwell(5_000);
    scoreboard.mac_tour_markets = proxy.snapshot('mac_tour_markets');

    proxy.reset();
    await macPage.getByRole('button', { name: 'Open the desk', exact: true }).click({ timeout: 20_000 });
    await waitDeskLive(macPage);
    await dwell(5_000);
    scoreboard.mac_tour_desk = proxy.snapshot('mac_tour_desk');

    // Return to Home shell before resetting counters so mac_tour_money measures only Money room navigation.
    await macPage.getByRole('button', { name: 'Home', exact: true }).click({ timeout: 20_000 });
    await waitMacHomeLive(macPage);
    await dwell(500);

    proxy.reset();
    await macPage.getByRole('tab', { name: 'Money', exact: true }).click({ timeout: 20_000 });
    await expect(macPage.locator('.money').first()).toBeVisible({ timeout: 30_000 });
    await dwell(5_000);
    scoreboard.mac_tour_money = proxy.snapshot('mac_tour_money');

    proxy.reset();
    await macPage.getByRole('tab', { name: 'Activity', exact: true }).click({ timeout: 20_000 });
    await expect(macPage.locator('.activity').first()).toBeVisible({ timeout: 30_000 });
    await dwell(5_000);
    scoreboard.mac_tour_activity = proxy.snapshot('mac_tour_activity');

    proxy.reset();
    await macPage.locator('.me > button', { has: macPage.locator('.me-name') }).click({ timeout: 20_000 });
    await expect(macPage.locator('.you.room').first()).toBeVisible({ timeout: 30_000 });
    await dwell(5_000);
    scoreboard.mac_tour_account = proxy.snapshot('mac_tour_account');

    scoreboard.mac_per_screen_tour_total = sumTour([
      scoreboard.mac_tour_markets,
      scoreboard.mac_tour_desk,
      scoreboard.mac_tour_money,
      scoreboard.mac_tour_activity,
      scoreboard.mac_tour_account,
    ]);
    console.log('WIRE_SCOREBOARD ' + JSON.stringify({ phase: 'mac_per_screen_tour_total', ...scoreboard.mac_per_screen_tour_total }));

    // 4. Mac 10-Minute Active Trading Session (600s real time)
    // Open Desk (BTC-PERP), ensure trading session key is authorised, verify exact equity & 7 positions before clock starts.
    await macPage.getByRole('button', { name: 'Open the desk', exact: true }).click({ timeout: 20_000 });
    await waitDeskLive(macPage);
    await switchDeskMarket(macPage, 'BTC-PERP');
    // First focus reveals the pending BTC order above the button. Otherwise it moves between
    // pointer-down and pointer-up on "Allow trading", so the ticket never receives the click.
    const ticket = macPage.getByRole('form', { name: 'Order for BTC-PERP', exact: true });
    await ticket.locator('[data-label="Size"] input').focus();
    await expect(ticket.locator('.exposure')).toContainText('BTC already waiting');
    await expect(ticket.locator('.orderAction button.cta')).toBeEnabled();
    await readyToTrade(macPage);
    await expect
      .poll(
        async () => {
          const shown = await positionsShown(macPage);
          return Array.isArray(shown) ? shown.length : 0;
        },
        { timeout: 30_000, message: 'Mac Desk shows all 7 seeded open positions' },
      )
      .toBe(7);
    await checkDeskEquity(macPage, recordVenue, 'session start');

    const macLog = { completed: [], failed: [], liveChecks: 0, tradesExecuted: 0, equitySamples: [] };
    proxy.reset('mac_10min_active_session');
    const macStart = Date.now();
    const macEnd = macStart + SESSION_DURATION_MS;
    const slotEnd = (i) => macStart + Math.round(((i + 1) * SESSION_DURATION_MS) / 10);

    const checkMacFreshness = async (tag) => {
      const sample = await checkDeskEquity(macPage, recordVenue, tag);
      macLog.liveChecks += 1;
      macLog.equitySamples.push({ tag, atSec: Math.round((Date.now() - macStart) / 1000), ...sample });
      return sample;
    };

    // Minute 0 (0-60s): BTC-PERP -> ETH-PERP market switch + freshness check
    await checkMacFreshness('min0_btc');
    await tryStep(macLog, 'min0_switch_eth', () => switchDeskMarket(macPage, 'ETH-PERP'));
    await sleepUntil(slotEnd(0));

    // Minute 1 (60-120s): SOL-PERP -> place real LTC-PERP market buy with stop
    await tryStep(macLog, 'min1_switch_sol', () => switchDeskMarket(macPage, 'SOL-PERP'));
    const boughtLtc = await tryStep(macLog, 'min1_buy_ltc_market', async () => {
      await switchDeskMarket(macPage, 'LTC-PERP');
      await fillTicket(macPage, { market: 'LTC-PERP', side: 'long', size: '0.5', stop: '82' });
      const rev = await review(theTrade(macPage));
      expect(rev.sends, rev.words).toBe(true);
      await send(theTrade(macPage));
      const res = await answer(theTrade(macPage));
      expect(res.result, res.words).toBe('accepted');
      await windowsAway(macPage);
      await expect.poll(() => ltcLong('0.5'), { timeout: 30_000 }).toBe(true);
      macLog.tradesExecuted += 1;
    });
    await sleepUntil(slotEnd(1));

    // Minute 2 (120-180s): LINK-PERP -> visit Home briefly -> back to Desk
    await tryStep(macLog, 'min2_switch_link', () => switchDeskMarket(macPage, 'LINK-PERP'));
    await tryStep(macLog, 'min2_visit_home', async () => {
      await macPage.getByRole('button', { name: 'Home', exact: true }).click({ timeout: 15_000 });
      await waitMacHomeLive(macPage);
      await dwell(8_000);
      await macPage.getByRole('button', { name: 'Open the desk', exact: true }).click({ timeout: 15_000 });
      await waitDeskLive(macPage);
    });
    await sleepUntil(slotEnd(2));

    const hasDogeLimit = async () =>
      (await recordVenue('/open-orders')).some(
        (o) => o.symbol === 'DOGE-PERP' && o.side === 'buy' && !o.trigger && sameDecimal(o.price, '0.18'),
      );
    // Minute 3 (180-240s): Place resting limit order on DOGE-PERP (price 0.18, stop 0.16)
    const placedLimit = await tryStep(macLog, 'min3_place_doge_limit', async () => {
      await switchDeskMarket(macPage, 'DOGE-PERP');
      await fillTicket(macPage, { market: 'DOGE-PERP', side: 'long', size: '200', price: '0.18', stop: '0.16' });
      const rev = await review(theTrade(macPage));
      expect(rev.sends, rev.words).toBe(true);
      await send(theTrade(macPage));
      const res = await answer(theTrade(macPage));
      expect(res.result, res.words).toBe('accepted');
      await windowsAway(macPage);
      await expect.poll(hasDogeLimit, { timeout: 30_000 }).toBe(true);
      macLog.tradesExecuted += 1;
    });
    await sleepUntil(slotEnd(3));

    // Minute 4 (240-300s): BTC-PERP freshness check -> visit Markets -> back to Desk
    await tryStep(macLog, 'min4_switch_btc', () => switchDeskMarket(macPage, 'BTC-PERP'));
    await checkMacFreshness('min4_btc');
    await tryStep(macLog, 'min4_visit_markets', async () => {
      await macPage.getByRole('button', { name: 'Markets', exact: true }).click({ timeout: 15_000 });
      await expect(macPage.getByRole('listbox', { name: 'Markets' }).or(macPage.locator('.markets')).first()).toBeVisible({
        timeout: 15_000,
      });
      await dwell(8_000);
      await macPage.getByRole('button', { name: 'Open the desk', exact: true }).click({ timeout: 15_000 });
      await waitDeskLive(macPage);
    });
    await sleepUntil(slotEnd(4));

    // Minute 5 (300-360s): Cancel resting limit order at 0.18 + switch to ETH-PERP
    if (placedLimit) {
      await tryStep(macLog, 'min5_cancel_doge_limit', async () => {
        const off = cancel(macPage, '0.18');
        const rev = await review(off);
        expect(rev.sends, rev.words).toBe(true);
        await send(off);
        const res = await answer(off);
        expect(res.result, res.words).toBe('accepted');
        await windowsAway(macPage);
        await expect.poll(hasDogeLimit, { timeout: 30_000 }).toBe(false);
        macLog.tradesExecuted += 1;
      });
    }
    await tryStep(macLog, 'min5_switch_eth', () => switchDeskMarket(macPage, 'ETH-PERP'));
    await sleepUntil(slotEnd(5));

    // Minute 6 (360-420s): Visit Money & Activity briefly -> back to Desk (BTC-PERP)
    await tryStep(macLog, 'min6_visit_money_activity', async () => {
      await macPage.getByRole('button', { name: 'Home', exact: true }).click({ timeout: 15_000 });
      await macPage.getByRole('tab', { name: 'Money', exact: true }).click({ timeout: 15_000 });
      await expect(macPage.locator('.money').first()).toBeVisible({ timeout: 15_000 });
      await dwell(8_000);
      await macPage.getByRole('tab', { name: 'Activity', exact: true }).click({ timeout: 15_000 });
      await expect(macPage.locator('.activity').first()).toBeVisible({ timeout: 15_000 });
      await dwell(8_000);
      await macPage.getByRole('button', { name: 'Open the desk', exact: true }).click({ timeout: 15_000 });
      await waitDeskLive(macPage);
    });
    await sleepUntil(slotEnd(6));

    // Minute 7 (420-480s): Close half of LTC-PERP + switch to SOL-PERP -> LINK-PERP
    if (boughtLtc) {
      await tryStep(macLog, 'min7_close_half_ltc', async () => {
        const half = closeHalf(macPage, 'LTC-PERP');
        const rev = await review(half);
        expect(rev.sends, rev.words).toBe(true);
        await send(half);
        const res = await answer(half);
        expect(res.result, res.words).toBe('accepted');
        await windowsAway(macPage);
        await expect.poll(() => ltcLong('0.25'), { timeout: 30_000 }).toBe(true);
        macLog.tradesExecuted += 1;
      });
    }
    await tryStep(macLog, 'min7_switch_sol_link', async () => {
      await switchDeskMarket(macPage, 'SOL-PERP');
      await dwell(4_000);
      await switchDeskMarket(macPage, 'LINK-PERP');
    });
    await sleepUntil(slotEnd(7));

    // Minute 8 (480-540s): Close remaining LTC-PERP + back to BTC-PERP
    if (boughtLtc) {
      await tryStep(macLog, 'min8_close_all_ltc', async () => {
        const all = closeAll(macPage, 'LTC-PERP');
        const rev = await review(all);
        expect(rev.sends, rev.words).toBe(true);
        await send(all);
        const res = await answer(all);
        expect(res.result, res.words).toBe('accepted');
        await windowsAway(macPage);
        await expect
          .poll(async () => !(await recordVenue('/positions')).some((p) => p.symbol === 'LTC-PERP'), { timeout: 30_000 })
          .toBe(true);
        macLog.tradesExecuted += 1;
      });
    }
    await tryStep(macLog, 'min8_switch_btc', () => switchDeskMarket(macPage, 'BTC-PERP'));
    await sleepUntil(slotEnd(8));

    // Minute 9 (540-600s): Hold on BTC-PERP watching live feed until exact 600s elapsed + final honesty check
    await sleepUntil(macEnd);
    const macTraffic = proxy.capture();
    const finalEquity = await checkMacFreshness('min9_final');

    scoreboard.mac_10min_active_session = proxy.snapshot(
      'mac_10min_active_session',
      {
        actionsCompleted: macLog.completed.length,
        actionsFailed: macLog.failed,
        tradesExecuted: macLog.tradesExecuted,
        liveChecks: macLog.liveChecks,
        equitySamples: macLog.equitySamples,
        finalEquityMatchesVenue: finalEquity.matches,
      },
      macTraffic,
    );

    expect(macLog.tradesExecuted, 'Mac 10-min session executed real trades').toBeGreaterThanOrEqual(1);
    expect(finalEquity.live, 'Mac Desk remained live with exact equity at 600s').toBe(true);
    expect(finalEquity.equity, 'Mac Desk equity present at 600s').not.toBeNull();
  } finally {
    await mac.ctx.close();
  }

  // Brief settle so closed Mac TCP sockets finish draining before Phone measurements begin.
  await dwell(1_500);

  // ══════════════════════════════════════════════════════════════════════════
  // PART 2: PHONE (393×852)
  // ══════════════════════════════════════════════════════════════════════════
  const phoneAuthCookies = await freshAuthCookies(browser, listed);
  const phone = await prepareBenchContext(browser, {
    viewport: { width: 393, height: 852 },
    authCookies: phoneAuthCookies,
    privateKey,
    chainId,
    phone: true,
  });
  const phonePage = phone.page;

  try {
    // 5. Phone Cold Open Home (393x852, empty cache -> /home -> live equity + 5s)
    proxy.reset();
    await phonePage.goto('/home');
    const phoneColdEquity = await waitPhoneHomeLive(phonePage);
    await dwell(5_000);
    scoreboard.phone_cold_open_home = proxy.snapshot('phone_cold_open_home', { equityShown: phoneColdEquity });
    expect(scoreboard.phone_cold_open_home.httpRequests.static, 'Cold open passed through the wire counter').toBeGreaterThan(0);

    // 6. Phone Warm Reload Home (393x852, warm cache -> reload -> live + 3s)
    proxy.reset();
    await phonePage.reload();
    const phoneWarmEquity = await waitPhoneHomeLive(phonePage);
    await dwell(3_000);
    scoreboard.phone_warm_reload_home = proxy.snapshot('phone_warm_reload_home', { equityShown: phoneWarmEquity });

    // 7. Phone Per-Screen Tour (Markets -> Coin sheet -> Money -> Activity, 5s each)
    proxy.reset();
    await tapPhoneRoom(phonePage, 'Markets');
    await expect(phonePage.getByRole('region', { name: 'Markets', exact: true })).toBeVisible({ timeout: 20_000 });
    await dwell(5_000);
    scoreboard.phone_tour_markets = proxy.snapshot('phone_tour_markets');

    proxy.reset();
    await selectPhoneCoin(phonePage, 'BTC');
    await dwell(5_000);
    scoreboard.phone_tour_coin_sheet = proxy.snapshot('phone_tour_coin_sheet');

    await closePhoneSheets(phonePage);
    proxy.reset();
    await tapPhoneRoom(phonePage, 'Money');
    await dwell(5_000);
    scoreboard.phone_tour_money = proxy.snapshot('phone_tour_money');

    proxy.reset();
    await tapPhoneRoom(phonePage, 'Activity');
    await dwell(5_000);
    scoreboard.phone_tour_activity = proxy.snapshot('phone_tour_activity');

    scoreboard.phone_per_screen_tour_total = sumTour([
      scoreboard.phone_tour_markets,
      scoreboard.phone_tour_coin_sheet,
      scoreboard.phone_tour_money,
      scoreboard.phone_tour_activity,
    ]);
    console.log('WIRE_SCOREBOARD ' + JSON.stringify({ phase: 'phone_per_screen_tour_total', ...scoreboard.phone_per_screen_tour_total }));

    // 8. Phone 10-Minute Active Trading Session (600s real time)
    await tapPhoneRoom(phonePage, 'Home');
    await waitPhoneHomeLive(phonePage);

    const phoneLog = { completed: [], failed: [], liveChecks: 0, tradesExecuted: 0, equitySamples: [] };
    const askedPhone = new Set();
    proxy.reset('phone_10min_active_session');
    const phoneStart = Date.now();
    const phoneEnd = phoneStart + SESSION_DURATION_MS;
    const phoneSlotEnd = (i) => phoneStart + Math.round(((i + 1) * SESSION_DURATION_MS) / 10);

    const checkPhoneHome = async (tag) => {
      await waitPhoneHomeLive(phonePage);
      const sample = await checkPhoneEquity(phonePage, recordVenue, tag);
      phoneLog.liveChecks += 1;
      phoneLog.equitySamples.push({ tag, atSec: Math.round((Date.now() - phoneStart) / 1000), ...sample });
      return sample.matches;
    };

    // Minute 0 (0-60s): Home live check -> open BTC coin sheet -> inspect chart spans
    await checkPhoneHome('min0_home');
    await tryStep(phoneLog, 'min0_btc_sheet', async () => {
      await selectSpan(await openPhoneCoin(phonePage, 'BTC'), 'Week');
      await dwell(6_000);
      await closePhoneSheets(phonePage);
    });
    await sleepUntil(phoneSlotEnd(0));

    // Minute 1 (60-120s): Open ETH coin sheet -> watch live updates -> close
    await tryStep(phoneLog, 'min1_eth_sheet', async () => {
      await openPhoneCoin(phonePage, 'ETH');
      await dwell(8_000);
      await closePhoneSheets(phonePage);
    });
    await sleepUntil(phoneSlotEnd(1));

    // Minute 2 (120-180s): Open LTC coin sheet -> place real Long via hold-to-confirm
    const phoneBoughtLtc = await tryStep(phoneLog, 'min2_phone_long_ltc', async () => {
      expect((await recordVenue('/positions')).some((p) => p.symbol === 'LTC-PERP')).toBe(false);
      const coinSheet = await openPhoneCoin(phonePage, 'LTC');
      await button(coinSheet, 'Long').tap({ timeout: 20_000 });
      const formSheet = phonePage.locator('.sh.on[data-page="trade"]:not(.under)');
      const field = (name) => formSheet.getByRole('textbox', { name });
      await field(/^Worth/).fill('50');
      await field('Stop, a price').fill('82');
      await field('Target, a price').fill('100');
      await field('Target, a price').blur();
      const reviewBtn = button(formSheet, 'Review');
      await openReview(formSheet, reviewBtn, askedPhone, phone.wallet);
      const reviewSheet = phonePage.getByRole('dialog', { name: 'Long LTC', exact: true });
      const holdBtn = button(reviewSheet, /^Hold to long LTC$/i);
      await allow(reviewSheet, holdBtn, askedPhone, phone.wallet);
      await expect(holdBtn).toBeEnabled({ timeout: 20_000 });
      const size = (await reviewSheet.getByText('Size', { exact: true }).locator('..').locator('b').innerText()).split(' ')[0];
      expect(toUnits(size)).toBeGreaterThan(0n);
      await holdBtn.click({ delay: 1_200 });
      await expect.poll(() => ltcLong(size), { timeout: 30_000 }).toBe(true);
      phoneLog.tradesExecuted += 1;
      await closePhoneSheets(phonePage);
    });
    await sleepUntil(phoneSlotEnd(2));

    // Minute 3 (180-240s): Return Home -> check live equity -> open SOL coin sheet
    await tryStep(phoneLog, 'min3_home_and_sol', async () => {
      await tapPhoneRoom(phonePage, 'Home');
      await checkPhoneHome('min3_home');
      await openPhoneCoin(phonePage, 'SOL');
      await dwell(8_000);
      await closePhoneSheets(phonePage);
    });
    await sleepUntil(phoneSlotEnd(3));

    // Minute 4 (240-300s): Check Money -> check Activity
    await tryStep(phoneLog, 'min4_money_activity', async () => {
      await tapPhoneRoom(phonePage, 'Money');
      await dwell(12_000);
      await tapPhoneRoom(phonePage, 'Activity');
      await dwell(12_000);
    });
    await sleepUntil(phoneSlotEnd(4));

    // Minute 5 (300-360s): Browse Markets -> open LINK coin sheet -> switch chart span
    await tryStep(phoneLog, 'min5_link_sheet', async () => {
      await selectSpan(await openPhoneCoin(phonePage, 'LINK'), 'Month');
      await dwell(8_000);
      await closePhoneSheets(phonePage);
    });
    await sleepUntil(phoneSlotEnd(5));

    // Minute 6 (360-420s): Open LTC coin sheet -> Close position via hold-to-confirm
    if (phoneBoughtLtc) {
      await tryStep(phoneLog, 'min6_phone_close_ltc', async () => {
        const coinSheet = await openPhoneCoin(phonePage, 'LTC');
        await button(coinSheet, 'Close').tap({ timeout: 20_000 });
        const closeSheet = phonePage.getByRole('dialog', { name: 'Close LTC', exact: true });
        const holdClose = button(closeSheet, /^Hold to close LTC$/i);
        await allow(closeSheet, holdClose, new Set(), phone.wallet);
        await expect(holdClose).toBeEnabled({ timeout: 20_000 });
        await holdClose.click({ delay: 1_200 });
        await expect
          .poll(async () => !(await recordVenue('/positions')).some((p) => p.symbol === 'LTC-PERP'), { timeout: 30_000 })
          .toBe(true);
        phoneLog.tradesExecuted += 1;
        await closePhoneSheets(phonePage);
      });
    }
    await sleepUntil(phoneSlotEnd(6));

    // Minute 7 (420-480s): Home check -> open BTC coin sheet watching live ticks
    await tryStep(phoneLog, 'min7_home_and_btc', async () => {
      await tapPhoneRoom(phonePage, 'Home');
      await checkPhoneHome('min7_home');
      await openPhoneCoin(phonePage, 'BTC');
      await dwell(10_000);
      await closePhoneSheets(phonePage);
    });
    await sleepUntil(phoneSlotEnd(7));

    // Minute 8 (480-540s): Money -> Activity -> Markets -> ETH sheet
    await tryStep(phoneLog, 'min8_tour_and_eth', async () => {
      await tapPhoneRoom(phonePage, 'Money');
      await dwell(6_000);
      await tapPhoneRoom(phonePage, 'Activity');
      await dwell(6_000);
      await openPhoneCoin(phonePage, 'ETH');
      await dwell(6_000);
      await closePhoneSheets(phonePage);
    });
    await sleepUntil(phoneSlotEnd(8));

    // Minute 9 (540-600s): Stay on Phone Home watching live updates until exact 600s elapsed
    await tryStep(phoneLog, 'min9_home_return', () => tapPhoneRoom(phonePage, 'Home'));
    await sleepUntil(phoneEnd);
    const phoneTraffic = proxy.capture();
    const phoneFinalFresh = await checkPhoneHome('min9_final');

    scoreboard.phone_10min_active_session = proxy.snapshot(
      'phone_10min_active_session',
      {
        actionsCompleted: phoneLog.completed.length,
        actionsFailed: phoneLog.failed,
        tradesExecuted: phoneLog.tradesExecuted,
        liveChecks: phoneLog.liveChecks,
        equitySamples: phoneLog.equitySamples,
        finalEquityMatchesVenue: phoneFinalFresh,
      },
      phoneTraffic,
    );

    expect(phoneLog.tradesExecuted, 'Phone 10-min session executed real trades').toBeGreaterThanOrEqual(1);
    expect(phoneFinalFresh, 'Phone Home remained live with exact equity at 600s').toBe(true);
    expect(phoneLog.liveChecks, 'Phone session recorded live equity checks').toBeGreaterThanOrEqual(2);
  } finally {
    await phone.ctx.close();
  }

  // Final combined summary line for easy parsing from GitHub Actions logs.
  const compact = Object.fromEntries(
    Object.entries(scoreboard).map(([name, s]) => [
      name,
      {
        durationMs: s.durationMs,
        tcpTotalBytes: s.tcpTotalBytes,
        tcpSentBytes: s.tcpSentBytes,
        tcpRecvBytes: s.tcpRecvBytes,
        httpTotal: s.httpRequests?.total ?? 0,
        httpApi: s.httpRequests?.api ?? 0,
        httpStatic: s.httpRequests?.static ?? 0,
        httpCoins: s.httpRequests?.coins ?? 0,
        httpFonts: s.httpRequests?.fonts ?? 0,
        wsFramesSent: s.wsFramesSent ?? 0,
        wsFramesRecv: s.wsFramesRecv ?? 0,
        wsTcpTotalBytes: (s.wsTcpSentBytes ?? 0) + (s.wsTcpRecvBytes ?? 0),
      },
    ]),
  );
  console.log('WIRE_SCOREBOARD_SUMMARY ' + JSON.stringify(compact));
  // Finish measuring both devices before rejecting an incomplete comparison.
  for (const [run, trades] of [
    [scoreboard.mac_10min_active_session, 5],
    [scoreboard.phone_10min_active_session, 2],
  ]) {
    expect(run.actionsFailed, `${run.phase} completed every planned step`).toEqual([]);
    expect(run.tradesExecuted, `${run.phase} verified every trade at the venue`).toBe(trades);
  }
});
