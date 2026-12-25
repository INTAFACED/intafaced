// World: book, restart
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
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
  numbersIn,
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
let seededPositions;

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
  // Replay stops exactly at the hour. Include its published test rate before copying the account.
  funding.push([until, fundingCount % 3 === 0 ? '-0.00001' : '0.0000125']);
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
  for (const name of assetFiles) {
    const file = path.join(assetsDir, name);
    const buf = fs.readFileSync(file);
    if (name.endsWith('.js')) {
      const lines = buf.toString('utf8').split('\n').length;
      totalJsBytes += buf.length;
      totalJsLines += lines;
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

  console.log(
    'WIRE_BUILD_SUMMARY ' +
      JSON.stringify({
        buildMs,
        jsFileCount: jsFiles.length,
        totalJsBytes,
        totalCssBytes,
        avgBytesPerLine: Math.round(avgBytesPerLine),
        servedEntry: { brotli: rawEntry.encoding === 'br', wireBytes: rawEntry.wireBytes, rawBytes: diskBytes.length },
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

  // Pin both seed histories to the same hour, including the timing of partial fills.
  const until = Math.floor(Date.now() / (60 * MINUTE)) * 60 * MINUTE;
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
    expect(out.venue.mine.owed, 'all test funding through the last replay hour is published and settled').toHaveLength(0);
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
  expect(toUnits(liveSummary.value.equity)).toBeGreaterThan(0n);
  // LINK's waiting order buys more before the first navigation. Check the original quantity
  // plus that actual fill, then preserve every resulting size and entry for both devices.
  for (const { coin, side, size } of BENCH_DESK) {
    const symbol = coin + '-PERP';
    const held = livePositions.value.find((p) => p.symbol === symbol);
    expect(held?.side).toBe(side === 'buy' ? 'long' : 'short');
    if (coin === 'LINK') expect(toUnits(held.size)).toBeGreaterThan(toUnits(String(size)));
    else expect(sameDecimal(held.size, String(size))).toBe(true);
  }
  seededPositions = livePositions.value.map(({ symbol, side, size, entryPrice }) => ({ symbol, side, size, entryPrice }));
  expect(liveOrders.value.length, 'seeded orders and exits').toBe(16);
  expect(liveBalances.value.length, 'seeded balances').toBe(14);

  console.log(
    'WIRE_SEED_SUMMARY ' +
      JSON.stringify({
        seedMs,
        actionsSent: out.sent,
        actionsRefused: out.refused,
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

// Only fixed route names reach the log. Never print an ask, an input, a validator or an answer.
const togetherRoutes = new Set(
  `account-history account-mode account-summary adl-disclosure agent-accounts agents arrivals balances best-prices book builder-fees
  candles convert/history convert/pairs deleverages departures deposit-routes deposits eligible-instruments fee-tier fees fills
  funding-history funding-payments gated-list insurance-fund isolated-margin leverage liquidation liquidation-alerts liquidations
  market-margin market-states markets orders orders/by-client-id orders/history orders/open orders/record own-moves position-mode
  positions protection-agent protection-agent/prepare protections risk-limits scheduled-cancel session session/start settlements
  prepare submit preview spot-agent spot-orders staking staking-account batch builder-fee-approval
  statements status sub-accounts tickers trades vault-holdings vaults withdrawals withdrawal-terms
  accountControls.getState accountCopy.books accountCopy.get accountCopy.read accountLook.books accountLook.read bots.recurring.list
  coolDown.get dailyLoss.get tradeLimit.get entryExits.list riskAlerts.list riskAlerts.get autoTopUp.get
  facts.pastPrices facts.marketDays facts.dayLines venueOrderLabels.list venueOwnActions.list venueReview.positions`.split(/\s+/),
);

// Count identical rows on successive full reads. Keep values in this test only.
const previousRows = new Map();
const charts = { full: 0, ends: 0, checked: 0, original: 0, shortened: 0, extraQuery:0, wireBodies:0, brBefore:0, brAfter:0, gzipBefore:0, gzipAfter:0 };
const comparisons = [];
function compressedSizes() {
  const br = raw=>zlib.brotliCompressSync(raw,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4,[zlib.constants.BROTLI_PARAM_MODE]:zlib.constants.BROTLI_MODE_TEXT,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:raw.byteLength}}).length;
  for(const [before,after] of comparisons) {
    charts.brBefore+=br(before);
    charts.brAfter+=br(after);
    charts.gzipBefore+=zlib.gzipSync(before,{level:6}).length;
    charts.gzipAfter+=zlib.gzipSync(after,{level:6}).length;
  }
}
function checkChart(key, answer) {
  if (answer?.status !== 200) return;
  if (answer.body) { charts.full++; return answer.body; }
  charts.ends++;
  const prior = previousRows.get(key);
  if (!prior || prior.length !== answer.rowCount || answer.candleEnd?.value?.length !== 1) return;
  const rows = prior.slice(0,-1).map(s=>JSON.parse(s));
  if (createHash('sha256').update(JSON.stringify(rows)).digest('base64url') !== answer.barPrefix) return;
  const body = {...answer.candleEnd, value:[...rows,answer.candleEnd.value[0]]};
  const canonical = JSON.stringify(body).replace(/("(?:asOf|reportedAt)":)"[^"]*"/g,'$1<S>');
  if ('W/"'+createHash('sha256').update(canonical).digest('hex').slice(0,16)+'"' !== answer.etag) return;
  charts.checked++;
  charts.original+=Buffer.byteLength(JSON.stringify(body));
  charts.shortened+=Buffer.byteLength(JSON.stringify(answer));
  return body;
}
function measureOverlap(key, route, answer) {
  if (answer?.status !== 200 || !['fills','candles','markets','account-history'].includes(route)) return;
  const rows = answer.body?.value;
  if (!Array.isArray(rows) || rows.length < 25) return;
  const now = rows.map(row=>JSON.stringify(row));
  const last = previousRows.get(key);
  previousRows.set(key,now);
  const bytes = line => Buffer.byteLength(line);
  const total = values => values.reduce((n,s)=>n+bytes(s),0);
  let prefix=0, suffix=0, common=0;
  if (last) {
    while (prefix<last.length && prefix<now.length && last[prefix]===now[prefix]) prefix++;
    while (suffix<last.length && suffix<now.length && last.at(-1-suffix)===now.at(-1-suffix)) suffix++;
    const seen = new Set(last);
    common = total(now.filter(s=>seen.has(s)));
  }
  console.log('ROW_COUNTS '+JSON.stringify([route,last?.length??0,now.length,prefix,suffix,total(now),common]));
}

// Logical sizes of the uncompressed JSON, separate from the socket counters. A 304 has a piece but no body.
function countTogether(stats, rawUrl, encoding, chunks) {
  try {
    const asks = new URL(rawUrl, UPSTREAM_ORIGIN).searchParams.getAll('ask');
    const bytes = Buffer.concat(chunks);
    const decode = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync, deflate: zlib.inflateSync }[encoding];
    const { answers } = JSON.parse((decode ? decode(bytes) : bytes).toString('utf8'));
    if (!Array.isArray(answers) || answers.length !== asks.length) throw new Error('Incomplete batch');
    const withoutChartCheck = answers.slice();
    for (const [i, answer] of answers.entries()) {
      const path = asks[i].split('?')[0].replace(/^\/api\/(?:v1\/venue|trade\/trpc)\//, '');
      const route = togetherRoutes.has(path) ? path : 'other';
      if(route==='candles') {
        const exact = checkChart(asks[i],answer);
        if (exact) withoutChartCheck[i] = {status:200, body:exact, etag:answer.etag};
      }
      measureOverlap(asks[i],route,answer);
      const row = stats.routes.get(route) ?? { count: 0, notModified: 0, bodyBytes: 0, pieceBytes: 0, missing: 0 };
      row.count += 1;
      if (answer === null) row.missing += 1;
      if (answer?.status === 304) row.notModified += 1;
      if (answer?.body !== undefined) row.bodyBytes += Buffer.byteLength(JSON.stringify(answer.body));
      row.pieceBytes += Buffer.byteLength(JSON.stringify(answer));
      stats.routes.set(route, row);
    }
    if (rawUrl.includes('&bars=')) {
      charts.extraQuery+=Buffer.byteLength(rawUrl)-Buffer.byteLength(rawUrl.replace(/&bars=[^&]*/g,''));
      charts.wireBodies+=bytes.length;
      comparisons.push([Buffer.from(JSON.stringify({answers:withoutChartCheck})),decode?decode(bytes):bytes]);
    }
  } catch {
    stats.unreadableBatches += 1;
  }
}

// A closed vocabulary for both sides of the comparison. Unknown paths still count, under a fixed alias.
// No method, filename, query string, input, account, address or credential is copied into the report.
const publicPaths = new Map([
  ['/', 'index'],
  ['/home', 'home'],
  ['/trade/futures', 'desk'],
  ['/api/v1/together', 'together'],
  ['/api/protocol/trpc/amm.pairs', 'market-pairs'],
  ['/api/identity/trpc/auth.refresh', 'sign-in-refresh'],
  ['/api/identity/trpc/preferences.get', 'preferences'],
  ['/api/identity/trpc/kyc.status', 'verification'],
  ['/api/identity/trpc/auth.selfFreezeStatus', 'freeze-status'],
  ['/api/identity/trpc/accountClosure.status', 'closure-status'],
  ['/api/notify/trpc/notify.list,notify.unreadCount', 'inbox-and-count'],
  ['/api/notify/trpc/notify.list', 'inbox'],
  ['/api/notify/trpc/notify.unreadCount', 'unread'],
  ['/api/bank/trpc/ownMoves.list', 'own-moves-list'],
  ['/api/bank/trpc/spaces.list', 'spaces'],
  ['/api/bank/trpc/payYourself.summary', 'spending-summary'],
  ['/api/protocol/trpc/embeddedWallet.status', 'wallet-status'],
  ['/api/indexer/trpc/explorer.address.txs', 'address-transactions'],
  ['/api/support/trpc/listMine', 'support-letters'],
  ['/api/notify/alerts', 'alerts'],
  ['/api/notify/trpc/notify.alerts', 'alerts'],
  ['/api/notify/trpc/notify.alertTriggers', 'alert-triggers'],
  ['/api/notify/trpc/notify.alertQuota', 'alert-quota'],
  ['/api/notify/trpc/notify.watchlistAlerts', 'watchlist-alerts'],
]);
for (const route of togetherRoutes) {
  publicPaths.set((route.includes('.') ? '/api/trade/trpc/' : '/api/v1/venue/') + route, route);
}
function endpoint(url) {
  const path = url.split('?')[0];
  const known = publicPaths.get(path);
  if (path.startsWith('/api/')) {
    if (known) return ['api', known];
    if (path.startsWith('/api/trade/trpc/')) return ['api', 'trade-other'];
    if (path.startsWith('/api/v1/venue/')) return ['api', 'venue-other'];
    if (path.startsWith('/api/notify/')) return ['api', 'notify-other'];
    for (const service of ['identity', 'protocol', 'bank', 'support', 'indexer', 'copy', 'wallet']) {
      if (path.startsWith('/api/' + service + '/')) return ['api', service + '-other'];
    }
    return ['api', 'api-other'];
  }
  if (path.startsWith('/coins/')) return ['coins', 'coins'];
  if (/\.(woff2?|ttf|otf)$/i.test(path)) return ['fonts', 'fonts'];
  if (path.endsWith('.js')) return ['static', 'javascript'];
  if (path.endsWith('.css')) return ['static', 'styles'];
  return ['static', known ?? 'static-other'];
}

function freshPhase(name, startedAt) {
  return {
    name,
    startedAt,
    http: { total: 0, static: 0, api: 0, coins: 0, fonts: 0 },
    upgrades: 0,
    endpoints: new Map(),
    together: { routes: new Map(), unreadableBatches: 0 },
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
  };
}

function reportTogether({ name, together: { routes, unreadableBatches } }) {
  const rows = [...routes]
    .sort((a, b) => b[1].pieceBytes - a[1].pieceBytes)
    .map(([route, r]) => [route, r.count, r.notModified, r.notModified / r.count, r.bodyBytes, r.pieceBytes, r.missing]);
  console.log(
    'WIRE_TOGETHER_JSON ' +
      JSON.stringify({
        session: name,
        unreadableBatches,
        columns: ['route', 'count', '304', '304Ratio', 'uncompressedBodyBytes', 'uncompressedPieceBytes', 'missing'],
        rows,
      }),
  );
}

// Chromium uses HTTP/1.1 here, with one outstanding request per browser socket. Count requests on arrival.
// Settle each socket at response finish, close and every phase boundary. A response spanning two phases
// therefore has one request but contributes actual bytes to both, including headers and chunk framing.
// The upgraded socket keeps its alias for its entire life, including both handshakes and every frame.
function measure(first) {
  const started = Date.now();
  const sockets = new Map();
  let phase = freshPhase(first, started);
  let closedSent = 0,
    closedRecv = 0,
    requests = 0;
  const totals = { tcpSentBytes: 0, tcpRecvBytes: 0, requestCount: 0, durationMs: 0 };
  function row(alias) {
    if (!phase.endpoints.has(alias)) phase.endpoints.set(alias, { count: 0, sent: 0, recv: 0 });
    return phase.endpoints.get(alias);
  }
  function settle(sock, cursor) {
    const sent = sock.bytesRead - cursor.sent;
    const recv = sock.bytesWritten - cursor.recv;
    if (!sent && !recv) return;
    const entry = row(cursor.alias);
    entry.sent += sent;
    entry.recv += recv;
    cursor.sent = sock.bytesRead;
    cursor.recv = sock.bytesWritten;
  }
  return {
    get phase() {
      return phase;
    },
    watch(sock) {
      const cursor = { sent: 0, recv: 0, alias: 'transport' };
      sockets.set(sock, cursor);
      sock.on('close', () => {
        if (phase) settle(sock, cursor);
        closedSent += sock.bytesRead;
        closedRecv += sock.bytesWritten;
        sockets.delete(sock);
      });
    },
    request(req, res) {
      const cursor = sockets.get(req.socket);
      if (!cursor) return null;
      if (res) {
        const [category, alias] = endpoint(req.url);
        cursor.alias = alias;
        phase.http.total += 1;
        phase.http[category] += 1;
        const sock = req.socket;
        res.once('finish', () => {
          if (phase) settle(sock, cursor);
          cursor.alias = 'transport';
        });
      } else {
        cursor.alias = req.url.split('?')[0] === '/ws/stream' ? 'market-stream' : 'socket-other';
        phase.upgrades += 1;
      }
      row(cursor.alias).count += 1;
      requests += 1;
      return this;
    },
    cut(next) {
      const ended = Date.now();
      let sent = closedSent,
        recv = closedRecv;
      for (const [sock, cursor] of sockets) {
        settle(sock, cursor);
        sent += sock.bytesRead;
        recv += sock.bytesWritten;
      }
      const current = phase;
      phase = next ? freshPhase(next, ended) : null;
      const { name, http, ws, upgrades, endpoints } = current;
      const durationMs = ended - current.startedAt;
      const tcpSentBytes = sent - totals.tcpSentBytes,
        tcpRecvBytes = recv - totals.tcpRecvBytes;
      const requestCount = http.total + upgrades;
      const rows = [...endpoints].map(([alias, e]) => [alias, e.count, e.sent, e.recv]).sort((a, b) => b[2] + b[3] - a[2] - a[3]);
      const sum = (i) => rows.reduce((n, r) => n + r[i], 0);
      expect([sum(1), sum(2), sum(3)], 'All endpoint counts and bytes reconcile with the browser sockets').toEqual([
        requestCount,
        tcpSentBytes,
        tcpRecvBytes,
      ]);
      totals.tcpSentBytes += tcpSentBytes;
      totals.tcpRecvBytes += tcpRecvBytes;
      totals.requestCount += requestCount;
      totals.durationMs += durationMs;
      expect(totals, 'Contiguous phases reconcile with the whole device run').toEqual({
        tcpSentBytes: sent,
        tcpRecvBytes: recv,
        requestCount: requests,
        durationMs: ended - started,
      });
      console.log(
        'WIRE_ENDPOINTS ' + JSON.stringify({ phase: name, columns: ['alias', 'requests', 'tcpSentBytes', 'tcpRecvBytes'], rows }),
      );
      reportTogether(current);
      return {
        phase: name,
        durationMs,
        tcpSentBytes,
        tcpRecvBytes,
        tcpTotalBytes: tcpSentBytes + tcpRecvBytes,
        requestCount,
        httpRequests: http,
        upgradeRequests: upgrades,
        wsFramesSent: ws.framesSent,
        wsFramesRecv: ws.framesRecv,
        wsTcpSentBytes: ws.tcpSentBytes,
        wsTcpRecvBytes: ws.tcpRecvBytes,
        ws,
      };
    },
  };
}

async function startWireProxy() {
  const upstreamAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
  const liveSockets = new Set();
  let meter = null;
  const server = http.createServer((req, res) => {
    const device = meter?.request(req, res);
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
        if (device && req.method === 'GET' && req.url.startsWith('/api/notify/trpc/')) {
          const chunks = [];
          ur.on('data', (chunk) => chunks.push(chunk));
          ur.on('end', () => {
            const keys = req.url.split('?')[0].split('/').pop().split(',').map((name) =>
              ['notify.alerts','notify.list','notify.unreadCount','notify.alertQuota','notify.alertTriggers','notify.channels'].includes(name) ? name.slice(7) : 'other');
            try {
              const bytes = Buffer.concat(chunks);
              const decode = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync, deflate: zlib.inflateSync }[encoding];
              const reply = JSON.parse((decode ? decode(bytes) : bytes).toString('utf8'));
              const answers = Array.isArray(reply) ? reply : [reply];
              console.log('NOTICE_CHECK ' + JSON.stringify([keys, status, answers.length === keys.length && answers.every(a=>a?.result && Object.hasOwn(a.result,'data'))]));
            } catch {
              console.log('NOTICE_CHECK ' + JSON.stringify([keys, status, false]));
            }
          });
        }
        if (device && status === 200 && req.url.startsWith('/api/v1/together?')) {
          const chunks = [];
          ur.on('data', (chunk) => chunks.push(chunk));
          // Logical pieces belong to the phase in which the complete answer arrived.
          ur.on('end', () => {
            if (device.phase) countTogether(device.phase.together, req.url, encoding, chunks);
          });
        }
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
    res.on('close', () => {
      if (!res.writableEnded) up.destroy();
    });
    req.pipe(up);
  });

  server.on('connection', (sock) => {
    liveSockets.add(sock);
    meter?.watch(sock);
    sock.on('close', () => liveSockets.delete(sock));
  });

  server.on('upgrade', (req, clientSocket, head) => {
    const device = meter?.request(req);
    const unmeasured = freshPhase(null, 0).ws;
    const stream = () => device?.phase?.ws ?? unmeasured;
    const upSocket = net.connect({ host: '127.0.0.1', port: CUSTOMER_PORT });
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = req.rawHeaders[i + 1];
      lines.push(`${k}: ${v}`);
    }
    const upgradeReq = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`);

    const onFrame = (dir) => (frame) => {
      const ws = stream();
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
        stream().tcpRecvBytes += chunk.length;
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
      stream().connectionsOpened += 1;
      if (/sec-websocket-extensions:[^\r\n]*permessage-deflate/i.test(headText)) stream().deflateNegotiated += 1;
      if (rest.length) {
        stream().tcpRecvBytes += rest.length;
        recvParser.push(rest);
        clientSocket.write(rest);
      }
      if (head.length) {
        stream().tcpSentBytes += head.length;
        sentParser.push(head);
        upSocket.write(head);
      }
      clientSocket.on('data', (c) => {
        stream().tcpSentBytes += c.length;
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
    begin(name) {
      if (meter) throw new Error('The previous device is still being measured');
      meter = measure(name);
    },
    cut(next) {
      const finished = meter.cut(next);
      if (!next) meter = null;
      return finished;
    },
    get startedAt() {
      return meter.phase.startedAt;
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
    report(`pageerror at ${where ?? 'unknown location'}`);
  });
  page.on('response', (response) => {
    if (response.ok()) return;
    if (response.request().method() !== 'POST') {
      const [, route] = endpoint(new URL(response.url()).pathname);
      if (['candles','facts.pastPrices'].includes(route)) console.log('HISTORY_REPLIES ' + JSON.stringify([phone ? 'phone' : 'mac', route, response.status()]));
      return;
    }
    const [, alias] = endpoint(new URL(response.url()).pathname);
    report(`POST ${alias} returned ${response.status()}`);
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
  const matchesVenue = async () => {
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
    return live && matches;
  };
  await expect.poll(matchesVenue, { timeout: 30_000, message: `Mac Desk matches the exchange at ${tag}` }).toBe(true);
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
async function checkHomeEquity(page, recordVenue, device, tag) {
  let sample;
  const matchesVenue = async () => {
    const [heading, shown, summary, deposits] = await Promise.all([
      page.locator(device === 'phone' ? '.t-head h1' : '.hero-sum h2').innerText(),
      device === 'phone' ? phoneHeadline(page) : page.locator('.hero-sum strong').innerText(),
      venueTotals(recordVenue),
      recordVenue('/deposits'),
    ]);
    // active-account-money seeds an own-wallet deposit in flight for three days.
    // It belongs to Home's total, but the exchange hasn't credited it to the Desk.
    const onItsWay = deposits.filter((d) => d.status === 'confirming');
    expect(onItsWay).toHaveLength(1);
    expect(onItsWay[0].asset).toBe('USDC');
    expect(toUnits(onItsWay[0].amount)).toBe(toUnits('500'));
    const expected = heading === 'In your trading account' ? toUnits(summary.equity) : toUnits(summary.total) + toUnits(onItsWay[0].amount);
    const cent = toUnits('0.01');
    const cents = (expected + cent / 2n) / cent;
    const matches =
      /^(Everything you have|What could be read|In your trading account)$/.test(heading) && positiveCash(shown) === cents * cent;
    sample = { matches };
    return matches;
  };
  await expect.poll(matchesVenue, { timeout: 30_000, message: `${device} Home matches the exchange at ${tag}` }).toBe(true);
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
  // NewDot precedes the Home label while away. It disappears as soon as Home becomes current.
  const room = button(nav, name === 'Home' ? /^(?:[1-9]\d* new(?:, one can’t wait)?\s*)?Home$/ : name);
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
  while (Date.now() < deadlineMs) await dwell(deadlineMs - Date.now());
}

async function tryStep(log, label, fn) {
  try {
    await fn();
    log.completed.push(label);
    return true;
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'timeout' : err?.matcherResult ? 'assertion' : 'step error';
    const line = err?.stack?.match(/next-wire-bench\.pw\.mjs:(\d+):/)?.[1];
    log.failed.push({ label, reason, line });
    console.warn(`[wire-bench] step "${label}" failed: ${reason} at line ${line ?? 'unknown'}`);
    return false;
  }
}

// Both device runs start and end with the same seven positions. Compare the exact venue sizes,
// and the rows as shown: the desk shows base quantity, the phone shows ticker and direction.
async function checkPositions(page, recordVenue, phone) {
  await expect
    .poll(
      async () => {
        const positions = await recordVenue('/positions');
        if (
          positions.length !== BENCH_DESK.length ||
          !seededPositions.every(({ symbol, side, size, entryPrice }) =>
            positions.some(
              (p) => p.symbol === symbol && p.side === side && sameDecimal(p.size, size) && sameDecimal(p.entryPrice, entryPrice),
            ),
          )
        )
          return false;
        const shown = phone
          ? await page.locator('.trades .ln-row.trade').evaluateAll((rows) =>
              rows.map((row) => ({
                market: row.querySelector('.ln b')?.firstChild?.textContent?.trim(),
                side: row.querySelector('.ln small span')?.textContent?.trim().toLowerCase(),
              })),
            )
          : await positionsShown(page);
        return (
          Array.isArray(shown) &&
          shown.length === positions.length &&
          positions.every((p) => {
            const market = p.symbol.split(':').at(-1);
            return shown.some(
              (row) =>
                row.market?.replace(/[▲▼].*$/, '-PERP') === (phone ? market.replace(/-PERP$/, '') : market) &&
                row.side === p.side &&
                (phone || (row.size != null && sameDecimal(row.size, p.size) && row.entry != null && sameDecimal(row.entry, p.entryPrice))),
            );
          })
        );
      },
      { timeout: 30_000, message: 'All seven seeded positions match the venue' },
    )
    .toBe(true);
}

function report(measured, extra = {}) {
  const result = { ...measured, ...extra };
  console.log('WIRE_SCOREBOARD ' + JSON.stringify(result));
  return result;
}

function sumPhases(name, phases) {
  const sum = (k) => phases.reduce((acc, p) => acc + (p[k] ?? 0), 0);
  return {
    phase: name,
    parts: phases.map((p) => p.phase),
    requestCount: sum('requestCount'),
    upgradeRequests: sum('upgradeRequests'),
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

test('see which watched data a buy and close restart on a large account', async ({ browser }) => {
  test.setTimeout(360_000);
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
    // Start before the first navigation in the fresh signed-in context. No warm-up, tour or reload.
    proxy.begin('mac_cold_open_home');
    await macPage.goto('/home');
    await waitMacHomeLive(macPage);
    await checkHomeEquity(macPage, recordVenue, 'mac', 'cold open');
    scoreboard.mac_cold_open_home = report(proxy.cut('mac_home_to_ready'));
    expect(scoreboard.mac_cold_open_home.httpRequests.static, 'Cold open passed through the wire counter').toBeGreaterThan(0);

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
    await checkPositions(macPage, recordVenue, false);
    await checkDeskEquity(macPage, recordVenue, 'session start');

    let changes = 0;
    macPage.on('console',msg=>{
      if(/^RELOAD_GROUP [\[\]\d, ]+$/.test(msg.text())) {
        console.log(msg.text());
        changes++;
      }
    });
    await switchDeskMarket(macPage, 'ETH-PERP');
    await dwell(3000);
    await switchDeskMarket(macPage, 'SOL-PERP');
    await dwell(3000);
    await switchDeskMarket(macPage, 'LTC-PERP');
    let deskGroups=0;
    const inspectGroup=(msg)=>{
      if(/^GROUP_PARTS [\[\]\d, ]+$/.test(msg.text())) {
        console.log(msg.text());
        deskGroups++;
      }
    };
    macPage.on('console',inspectGroup);
    await dwell(145000);
    macPage.off('console',inspectGroup);
    expect(deskGroups).toBeGreaterThan(0);
    await fillTicket(macPage, { market: 'LTC-PERP', side: 'long', size: '0.5', stop: '82' });
    const rev = await review(theTrade(macPage));
    expect(rev.sends, rev.words).toBe(true);
    await dwell(1000);
    report(proxy.cut('after_buy'));
    await send(theTrade(macPage));
    const res = await answer(theTrade(macPage));
    expect(res.result, res.words).toBe('accepted');
    await windowsAway(macPage);
    await expect.poll(() => ltcLong('0.5'), { timeout: 30_000 }).toBe(true);
    await checkDeskEquity(macPage,recordVenue,'after buying');
    await dwell(8000);
    report(proxy.cut('before_close'));
    await switchDeskMarket(macPage, 'BTC-PERP');
    await dwell(6000);
    const all = closeAll(macPage, 'LTC-PERP');
    const back = await review(all);
    expect(back.sends, back.words).toBe(true);
    report(proxy.cut('after_close'));
    await send(all);
    const done = await answer(all);
    expect(done.result, done.words).toBe('accepted');
    await windowsAway(macPage);
    await expect.poll(async () => !(await recordVenue('/positions')).some((p) => p.symbol === 'LTC-PERP'), { timeout: 30_000 }).toBe(true);
    await checkPositions(macPage,recordVenue,false);
    await checkDeskEquity(macPage,recordVenue,'after close');
    await dwell(8000);
    report(proxy.cut());
    expect(changes).toBeGreaterThanOrEqual(2);
    compressedSizes();
    console.log('CHART_CHECK '+JSON.stringify(charts));
    expect(charts.ends).toBeGreaterThan(0);
    expect(charts.checked).toBe(charts.ends);
    expect(charts.brAfter+charts.extraQuery).toBeLessThan(charts.brBefore);
    expect(charts.gzipAfter+charts.extraQuery).toBeLessThan(charts.gzipBefore);
  } finally {
    await mac.ctx.close();
  }
});
