// World: book, restart
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { encodeVenueWire, venueClientOrderId } from '@intafaced/venue-contracts';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { localStackState } from '../../../../tooling/scripts/local-test-facts.mjs';
import { localPgBin } from '../../../../tooling/scripts/local-test-state.mjs';
import { practiceAccountsFile } from '../../../../tooling/scripts/local-test-venue.mjs';
import { expect, test } from './journey.mjs';
import { openToTrade, fillTicket, theTrade, review, send, answer, positionsShown, windowsAway } from './next-front.mjs';
import { venueRecord } from './venue.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { DEVICE_KEY, EDGE, ORIGIN, ROOT, STACK_PORTS, mailedCodes, nextMailedCode, pause, restartService, stopService } from './stack.mjs';
import { TEST_VENUE, signPrepared, venueForThisFile } from './venue.mjs';

// Standalone services benchmark on offline `practice-test` (real PracticeStore SQLite +
// testRealMarket, zero internet calls). Seeds a realistic 90-day big account in SQLite + Postgres and measures
// all three hot roads under 25 concurrent HTTP + WebSocket background load workers.

const LOAD_WORKERS = 25;
const ROAD1_ORDERS = 25;
const ROAD2_COLD_MARKETS = 15;
const ROAD2_TICK_MOVES = 10;
const ROAD2_CADENCE_WINDOW_MS = 5_000;
const ROAD2_HTTP_ITERS = 20;
const ROAD3_CYCLES = 10;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const TEST_CHAIN_ID = 84532;
const DB_NAME = 'intafaced_local_test';

// Big-account seed scale (primary account + lighter realistic history on the 25 concurrent load accounts).
const PRIMARY_SEED = {
  placeOrderActions: 600,
  placeOrdersActions: 300, // 300 entries + 300 stops + 300 targets = 900 SQLite orders
  extraHistoryOrders: 300, // total historical SQLite orders = 1,800 (+ 8 live resting orders)
  fills: 10_000,
  pastFills: 300,
  fundings: 1_600,
  pastFundings: 300,
  points: 4_000,
  withdrawals: 20,
};

const LOAD_ACCOUNT_SEED = {
  placeOrderActions: 50,
  placeOrdersActions: 20,
  fills: 100,
  fundings: 100,
  points: 200,
  withdrawals: 3,
};

const SEED_MARKETS = [
  { symbol: 'BTC-PERP', price: '60000', stopBelow: '57500', tpAbove: '63000', size: '0.01' },
  { symbol: 'ETH-PERP', price: '3000', stopBelow: '2850', tpAbove: '3180', size: '0.1' },
  { symbol: 'SOL-PERP', price: '150', stopBelow: '142', tpAbove: '160', size: '2' },
  { symbol: 'AVAX-PERP', price: '30', stopBelow: '28.5', tpAbove: '32', size: '10' },
  { symbol: 'LINK-PERP', price: '20', stopBelow: '19', tpAbove: '21.5', size: '15' },
  { symbol: 'xyz:NVDA-PERP', price: '140', stopBelow: '133', tpAbove: '148', size: '2' },
];

test.describe.configure({ mode: 'default' });
venueForThisFile(test, 'practice-test');

// ── PracticeStore codec (mirrors packages/venue-practice/src/codec.ts) ──

function wrapCodec(value) {
  if (typeof value === 'bigint') return { $n: value.toString() };
  if (value instanceof Date) return { $d: value.toISOString() };
  if (value instanceof Map) return { $m: [...value].map(([k, v]) => [wrapCodec(k), wrapCodec(v)]) };
  if (value instanceof Set) return { $s: [...value].map(wrapCodec) };
  if (Array.isArray(value)) return value.map(wrapCodec);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (v === undefined ? [] : [[k, wrapCodec(v)]])));
}

function unwrapCodec(_key, value) {
  if (value === null || typeof value !== 'object') return value;
  if ('$n' in value) return BigInt(String(value.$n));
  if ('$d' in value) return new Date(String(value.$d));
  if ('$m' in value && Array.isArray(value.$m)) return new Map(value.$m);
  if ('$s' in value && Array.isArray(value.$s)) return new Set(value.$s);
  return value;
}

const freezeCodec = (value) => JSON.stringify(wrapCodec(value));
const thawCodec = (text) => JSON.parse(text, unwrapCodec);

const sha256Hex = (text) => `0x${createHash('sha256').update(text).digest('hex')}`;
const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const sqlQuote = (text) => `'${String(text).replace(/'/g, "''")}'`;

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round2(sorted[idx]);
}

function summarizeSamples(samples, { errors = 0, timeouts = 0, slow5000ms = null, extra = {} } = {}) {
  const sorted = [...samples].sort((a, b) => a - b);
  const count = sorted.length;
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const slow = slow5000ms ?? sorted.filter((v) => v >= 5_000).length;
  return {
    count,
    min: count ? round2(sorted[0]) : null,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: count ? round2(sorted[count - 1]) : null,
    mean: count ? round2(sum / count) : null,
    errors,
    timeouts,
    slow5000ms: slow,
    ...extra,
  };
}

// ── Direct HTTP helpers (no silent retries so latency & errors are measured honestly) ──

async function timedFetch(url, { method = 'GET', token = null, body = undefined, timeoutMs = 20_000, headers: extraHeaders = {} } = {}) {
  const headers = {
    origin: ORIGIN,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...extraHeaders,
  };
  const started = performance.now();
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    const ms = performance.now() - started;
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* keep raw text */
    }
    return {
      ok: res.status === 200,
      status: res.status,
      ms,
      bytes: Buffer.byteLength(text, 'utf8'),
      body: parsed,
      timedOut: false,
      error: res.status === 200 ? null : `HTTP ${res.status}: ${text.slice(0, 200)}`,
    };
  } catch (err) {
    const ms = performance.now() - started;
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      ms,
      bytes: 0,
      body: null,
      timedOut,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function loginWithToken(who) {
  const res = await timedFetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    body: { deviceKey: DEVICE_KEY, identifier: who.email, password: who.password },
    timeoutMs: 30_000,
  });
  expect(res.status, `auth.login for ${who.email}: ${res.error}`).toBe(200);
  const data = res.body?.result?.data;
  expect(typeof data?.accessToken, `missing accessToken for ${who.email}`).toBe('string');
  return { userId: data.userId, token: data.accessToken };
}

async function connectWalletWithToken(token, privateKey) {
  const signer = privateKeyToAccount(privateKey);
  const challenged = await timedFetch(`${EDGE}/api/protocol/trpc/venueWallet.challenge`, {
    method: 'POST',
    token,
    body: { address: signer.address, origin: ORIGIN },
    timeoutMs: 30_000,
  });
  expect(challenged.status, `venueWallet.challenge: ${challenged.error}`).toBe(200);
  const { challenge, message } = challenged.body.result.data;
  const signature = await signer.signMessage({ message });
  const opened = await timedFetch(`${EDGE}/api/protocol/trpc/venueWallet.open`, {
    method: 'POST',
    token,
    body: { challenge, signature },
    timeoutMs: 30_000,
  });
  expect(opened.status, `venueWallet.open: ${opened.error}`).toBe(200);
  return opened.body.result.data;
}

async function createTraderHttp(prefix, index) {
  const suffix = `${Date.now().toString(36)}x${index}x${randomBytes(2).toString('hex')}`;
  const handle = `${prefix}${suffix}`;
  const email = `${handle}@local-test.invalid`;
  const password = `TEST-${randomBytes(9).toString('base64url')}-9a`;
  const who = { handle, email, password };
  const idHeaders = { cookie: `ifc_dk=${DEVICE_KEY}` };

  const idPost = async (proc, body) => {
    const res = await timedFetch(`${EDGE}/api/identity/trpc/${proc}`, {
      method: 'POST',
      headers: idHeaders,
      body,
      timeoutMs: 30_000,
    });
    expect(res.status, `${proc} for ${email}: ${res.error}`).toBe(200);
    return res.body.result.data;
  };

  const seen = mailedCodes(email).length;
  const { flowId } = await idPost('auth.loginCodeRequest', { identifier: email });
  const code = await nextMailedCode(email, seen, 30_000);
  const opened = await idPost('auth.loginWithCode', { flowId, code });
  expect(opened.next, `expected about_you for ${email}: ${JSON.stringify(opened)}`).toBe('about_you');
  const finished = await idPost('auth.signUpFinish', {
    flowId: opened.flowId,
    ticket: opened.ticket,
    email,
    legalName: 'TEST Person',
    handle,
    password,
    country: 'DE',
    usPerson: false,
    dateOfBirth: '1990-05-01',
    accountType: 'individual',
  });
  expect(finished.trading?.state, `trading checks for ${email}: ${JSON.stringify(finished.trading)}`).toBe('cleared');

  // Single login per trader so the session family (`fam`) stays constant across session/start and all signed orders.
  const { userId, token } = await loginWithToken(who);
  const privateKey = generatePrivateKey();
  const ownerKey = privateKeyToAccount(privateKey);
  const owner = ownerKey.address.toLowerCase();

  await connectWalletWithToken(token, privateKey);

  // Trigger PracticeVenue account creation + automatic 10,000 TEST USDC starting grant.
  const bal = await timedFetch(`${EDGE}/api/v1/venue/balances?owner=${owner}`, { token, timeoutMs: 30_000 });
  expect(bal.status, `initial balances for ${owner}: ${bal.error}`).toBe(200);
  expect(bal.body.value.some((b) => b.asset === 'USDC' && Number(b.total) > 0)).toBe(true);

  return { who, userId, token, privateKey, ownerKey, owner, sessionKey: null, sessionAddress: null };
}

async function setupTradingPermissions(trader, builderAddress) {
  // 1. Approve builder fee with owner wallet.
  if (builderAddress) {
    const prepFee = await timedFetch(`${EDGE}/api/v1/venue/prepare`, {
      method: 'POST',
      token: trader.token,
      body: {
        owner: trader.owner,
        subAccount: null,
        signer: { role: 'owner', address: trader.owner },
        intent: { kind: 'approve_builder_fee', builder: builderAddress, maxFeeBps: '10' },
        actionKey: `bench:builder:${trader.owner}`,
      },
      timeoutMs: 30_000,
    });
    expect(prepFee.status, `approve_builder_fee prepare: ${prepFee.error}`).toBe(200);
    const feeSig = await signPrepared(trader.ownerKey, prepFee.body.prepared);
    const sentFee = await timedFetch(`${EDGE}/api/v1/venue/submit`, {
      method: 'POST',
      token: trader.token,
      body: { actionKey: prepFee.body.actionKey, signature: feeSig },
      timeoutMs: 30_000,
    });
    expect(sentFee.status, `approve_builder_fee submit: ${sentFee.error}`).toBe(200);
    expect(sentFee.body.outcome).toMatchObject({ definite: true, accepted: true });
  }

  // 2. Start trading session key (agent) bound to this sign-in's session family.
  const sessionKey = privateKeyToAccount(generatePrivateKey());
  const sessionAddress = sessionKey.address.toLowerCase();
  const started = await timedFetch(`${EDGE}/api/v1/venue/session/start`, {
    method: 'POST',
    token: trader.token,
    body: { owner: trader.owner, agentAddress: sessionAddress },
    timeoutMs: 30_000,
  });
  expect(started.status, `session/start: ${started.error}`).toBe(200);
  const sessSig = await signPrepared(trader.ownerKey, started.body.prepared);
  const sentSess = await timedFetch(`${EDGE}/api/v1/venue/submit`, {
    method: 'POST',
    token: trader.token,
    body: { actionKey: started.body.actionKey, signature: sessSig },
    timeoutMs: 30_000,
  });
  expect(sentSess.status, `session/start submit: ${sentSess.error}`).toBe(200);
  expect(sentSess.body.outcome).toMatchObject({ definite: true, accepted: true });

  trader.sessionKey = sessionKey;
  trader.sessionAddress = sessionAddress;
}

async function runInBatches(items, concurrency, fn) {
  const results = Array.from({ length: items.length });
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

async function waitUntilMarketsTrading(token, waitMs = 30_000) {
  let listed = null;
  await expect
    .poll(
      async () => {
        const res = await timedFetch(`${EDGE}/api/v1/venue/markets`, { token, timeoutMs: 10_000 });
        if (!res.ok || !Array.isArray(res.body?.value)) return false;
        const btc = res.body.value.find((m) => m.symbol === 'BTC-PERP');
        const nvda = res.body.value.find((m) => m.symbol === 'xyz:NVDA-PERP');
        if (btc?.status === 'trading' && btc?.mark?.known && nvda?.status === 'trading' && nvda?.mark?.known) {
          listed = res.body.value;
          return true;
        }
        return false;
      },
      { timeout: waitMs, intervals: [300], message: `practice-test markets became trading within ${waitMs}ms` },
    )
    .toBe(true);
  return listed;
}

async function waitUntilWsReady(waitMs = 30_000) {
  const url = `http://127.0.0.1:${STACK_PORTS.ws}/ready`;
  let readyBody = null;
  await expect
    .poll(
      async () => {
        const res = await timedFetch(url, { timeoutMs: 5_000 });
        if (res.ok && res.body?.ready === true && Array.isArray(res.body.markets) && res.body.markets.includes('BTC-PERP')) {
          readyBody = res.body;
          return true;
        }
        return false;
      },
      { timeout: waitMs, intervals: [300], message: `svc-ws listed BTC-PERP within ${waitMs}ms` },
    )
    .toBe(true);
  return readyBody;
}

// ── Big-account SQLite + Postgres seeding ──

function buildOrderObj({
  epoch,
  no,
  seq,
  cloid,
  symbol,
  side,
  type,
  timeInForce,
  price,
  amount,
  status,
  reduceOnly = false,
  cancelReason = null,
  origin = 'user',
  trigger = undefined,
  parentClientOrderId = undefined,
  label = undefined,
}) {
  return {
    venueOrderId: `${epoch}-${no}-${seq}`,
    venueClientOrderId: cloid,
    symbol,
    side,
    type,
    timeInForce,
    price,
    amount,
    filled: status === 'filled' ? amount : 0n,
    remaining: status === 'filled' ? 0n : amount,
    averagePrice: status === 'filled' ? price : null,
    status,
    locked: 0n,
    lockedAsset: 'USDC',
    reduceOnly,
    cancelReason,
    origin,
    originRef: null,
    ...(trigger ? { trigger } : {}),
    ...(parentClientOrderId ? { parentClientOrderId } : {}),
    ...(label ? { label } : {}),
  };
}

function waitingAtSubmit(order) {
  return {
    ...order,
    status: 'open',
    filled: 0n,
    remaining: order.amount,
    averagePrice: null,
    cancelReason: null,
    trigger: { ...order.trigger, state: 'waiting', triggeredAt: null },
  };
}

function buildPgPreparedAction({ venueId, owner, signer, intent, nonce, cloid, builderFee, preparedAt }) {
  const typedData = {
    domain: { name: 'INTAFACED Practice', version: '1', chainId: TEST_CHAIN_ID },
    types: {},
    primaryType: 'Action',
    message: { venue: venueId, owner, nonce, kind: intent.kind },
  };
  return {
    venueId,
    account: { venueId, owner, subAccount: null },
    signer,
    intent,
    nonce,
    venueClientOrderId: cloid,
    typedData,
    digest: sha256Hex(`${venueId}:${owner}:${nonce}:${intent.kind}:${cloid ?? ''}`),
    builderFee,
    preparedAt,
    expiresAtMs: preparedAt.getTime() + 2 * DAY_MS,
  };
}

function seedPracticeSqlite({ sqliteFile, venueId, primary, loadTraders, builderAddress, parseAmount, PracticeStore }) {
  const db = new DatabaseSync(sqliteFile);
  const pgActions = [];
  const summary = {
    primary: {
      positions: 6,
      liveOrders: 8,
      historicalOrders: 0,
      fills: 0,
      pastFills: 0,
      fundings: 0,
      pastFundings: 0,
      points: 0,
      withdrawals: 0,
    },
    loadAccounts: {
      count: loadTraders.length,
      totalHistoricalOrders: 0,
      totalFills: 0,
      totalFundings: 0,
      totalPoints: 0,
      totalWithdrawals: 0,
    },
  };

  try {
    db.exec('PRAGMA synchronous = FULL');
    const epochRow = db.prepare('SELECT v FROM venue WHERE k = ?').get('epoch');
    const epoch = epochRow?.v ?? 'bench001';
    const nowMs = Date.now();
    const hourNow = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
    const feeBps = parseAmount('0.5');
    const builderFeeObj = builderAddress ? { builder: builderAddress, feeBps } : null;

    const insEntry = db.prepare('INSERT INTO entries (account, seq, kind, ref, amount, at) VALUES (?, ?, ?, ?, ?, ?)');
    const insArrival = db.prepare('INSERT INTO arrivals (account, id, at, body) VALUES (?, ?, ?, ?)');
    const insOrder = db.prepare('INSERT OR REPLACE INTO orders (account, cloid, live, placed_at, seq, body) VALUES (?, ?, ?, ?, ?, ?)');
    const insFill = db.prepare('INSERT INTO fills (account, seq, at, body) VALUES (?, ?, ?, ?)');
    const insPastFill = db.prepare('INSERT INTO past_fills (account, seq, body) VALUES (?, ?, ?)');
    const insFunding = db.prepare('INSERT INTO fundings (account, ref, at, body) VALUES (?, ?, ?, ?)');
    const insPastFunding = db.prepare('INSERT INTO past_fundings (account, seq, body) VALUES (?, ?, ?)');
    const insPoint = db.prepare('INSERT OR REPLACE INTO points (account, at, value, pnl) VALUES (?, ?, ?, ?)');
    const insWithdrawal = db.prepare('INSERT OR REPLACE INTO withdrawals (account, nonce, pending, at, body) VALUES (?, ?, ?, ?, ?)');
    const updAccount = db.prepare('UPDATE accounts SET version = ?, state = ? WHERE no = ?');

    const seedOneAccount = (trader, isPrimary) => {
      const row = db.prepare('SELECT no, version, state FROM accounts WHERE owner = ?').get(trader.owner);
      if (!row) throw new Error(`account ${trader.owner} missing from practice-accounts.sqlite`);
      const no = row.no;
      const state = thawCodec(row.state);

      // Reconcile entries sum so PracticeStore.load() accounting invariant holds to the wei.
      const existingEntries = db.prepare('SELECT seq, amount FROM entries WHERE account = ?').all(no);
      const existingSum = existingEntries.reduce((acc, r) => acc + BigInt(r.amount), 0n);
      const maxEntrySeq = existingEntries.reduce((acc, r) => Math.max(acc, r.seq), 0);

      const isolatedMargin = isPrimary ? parseAmount('700') : 0n;
      const targetCash = isPrimary ? parseAmount('99300') : parseAmount('25000');
      const targetBooked = targetCash + isolatedMargin;
      const depositDelta = targetBooked - existingSum;
      const depositAt = nowMs - 89 * DAY_MS;

      if (depositDelta !== 0n) {
        const depositRef = `bench:deposit:${no}:1`;
        insEntry.run(no, maxEntrySeq + 1, 'deposit', depositRef, depositDelta.toString(), depositAt);
        insArrival.run(
          no,
          depositRef,
          depositAt,
          freezeCodec({
            arrivalId: depositRef,
            kind: 'deposit',
            asset: 'USDC',
            amount: depositDelta,
            arrivedAt: new Date(depositAt),
          }),
        );
      }

      const positions = new Map();
      const settings = new Map();
      if (isPrimary) {
        positions.set('BTC-PERP', { size: parseAmount('0.15'), cost: parseAmount('8925'), margin: 0n, fundedThrough: hourNow });
        positions.set('ETH-PERP', { size: -parseAmount('2.5'), cost: -parseAmount('7625'), margin: 0n, fundedThrough: hourNow });
        positions.set('SOL-PERP', { size: parseAmount('40'), cost: parseAmount('5880'), margin: 0n, fundedThrough: hourNow });
        positions.set('AVAX-PERP', { size: parseAmount('120'), cost: parseAmount('3540'), margin: 0n, fundedThrough: hourNow });
        positions.set('LINK-PERP', { size: -parseAmount('180'), cost: -parseAmount('3672'), margin: 0n, fundedThrough: hourNow });
        positions.set('xyz:NVDA-PERP', {
          size: parseAmount('25'),
          cost: parseAmount('3450'),
          margin: isolatedMargin,
          fundedThrough: hourNow,
        });
        settings.set('BTC-PERP', { x: 10, mode: 'cross' });
        settings.set('ETH-PERP', { x: 5, mode: 'cross' });
        settings.set('SOL-PERP', { x: 5, mode: 'cross' });
        settings.set('AVAX-PERP', { x: 5, mode: 'cross' });
        settings.set('LINK-PERP', { x: 4, mode: 'cross' });
        settings.set('xyz:NVDA-PERP', { x: 5, mode: 'isolated' });
      } else {
        positions.set('BTC-PERP', { size: parseAmount('0.02'), cost: parseAmount('1195'), margin: 0n, fundedThrough: hourNow });
        positions.set('ETH-PERP', { size: -parseAmount('0.5'), cost: -parseAmount('1510'), margin: 0n, fundedThrough: hourNow });
        settings.set('BTC-PERP', { x: 5, mode: 'cross' });
        settings.set('ETH-PERP', { x: 5, mode: 'cross' });
      }

      const todayKey = new Date(nowMs).toISOString().slice(0, 10);
      const volume = new Map([[todayKey, parseAmount(isPrimary ? '1850000' : '125000')]]);

      const nextState = {
        ...state,
        cash: targetCash,
        booked: targetBooked,
        putIn: depositDelta,
        coins: new Map(),
        used: true,
        seq: 5_000,
        positions,
        settings,
        owed: [],
        volume,
        liquidating: new Map(),
        cancelsAt: null,
        lastFired: null,
      };
      updAccount.run(row.version + 1, freezeCodec(nextState), no);

      const cfg = isPrimary ? PRIMARY_SEED : LOAD_ACCOUNT_SEED;
      let orderSeq = 1;
      const recordedOrderCloids = [];
      const agentSigner = { role: 'agent', address: trader.sessionAddress };
      const ownerSigner = { role: 'owner', address: trader.owner };

      // 1. place_order actions (Postgres + matching SQLite orders)
      const poSpanMs = 88 * DAY_MS;
      for (let i = 0; i < cfg.placeOrderActions; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const atMs = nowMs - poSpanMs + Math.floor((i * poSpanMs) / Math.max(1, cfg.placeOrderActions));
        const atDate = new Date(atMs);
        const side = i % 2 === 0 ? 'buy' : 'sell';
        const key = `bench:po:${trader.owner}:${i}`;
        const cloid = venueClientOrderId(venueId, key);
        const price = parseAmount(mkt.price);
        const amount = parseAmount(mkt.size);
        const label = i % 5 === 0 ? `bench-po-${i}` : undefined;
        const seq = orderSeq++;
        const orderObj = buildOrderObj({
          epoch,
          no,
          seq,
          cloid,
          symbol: mkt.symbol,
          side,
          type: 'limit',
          timeInForce: 'GTC',
          price,
          amount,
          status: 'filled',
          label,
        });
        insOrder.run(
          no,
          cloid,
          0,
          atMs,
          seq,
          freezeCodec({ seq, placedAt: atDate, builderFee: builderFeeObj, parent: null, order: orderObj }),
        );
        recordedOrderCloids.push({ cloid, mkt, side, price, amount, atMs });

        const intent = {
          kind: 'place_order',
          symbol: mkt.symbol,
          side,
          type: 'limit',
          timeInForce: 'GTC',
          price,
          amount,
          reduceOnly: false,
          clientOrderKey: key,
          builderFee: builderFeeObj,
          ...(label ? { label } : {}),
        };
        const nonce = String(atMs * 10 + 1);
        const prepared = buildPgPreparedAction({
          venueId,
          owner: trader.owner,
          signer: agentSigner,
          intent,
          nonce,
          cloid,
          builderFee: builderFeeObj,
          preparedAt: atDate,
        });
        pgActions.push({
          userId: trader.userId,
          businessKey: key,
          venueId,
          kind: 'place_order',
          prepared,
          digest: prepared.digest,
          signature: { digest: prepared.digest, signature: `0x${'11'.repeat(65)}`, signedBy: agentSigner.address },
          lastOutcome: { definite: true, accepted: true, venueRef: orderObj.venueOrderId, order: orderObj, asOf: atDate },
          createdAt: atDate,
          isPrimary,
        });
      }

      // 2. place_orders (entry + stop_loss + take_profit) actions (Postgres + matching SQLite orders)
      // Keys match protections.ts venueView (`order:<owner>:<id>:(stop_loss|take_profit)`) so GET /venue/protections parses every exit.
      const posSpanMs = 85 * DAY_MS;
      for (let i = 0; i < cfg.placeOrdersActions; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const atMs = nowMs - posSpanMs + Math.floor((i * posSpanMs) / Math.max(1, cfg.placeOrdersActions));
        const atDate = new Date(atMs);
        const actionKey = `order:${trader.owner}:bench-pos-${i}`;
        const entryKey = `${actionKey}:entry`;
        const stopKey = `${actionKey}:stop_loss`;
        const tpKey = `${actionKey}:take_profit`;
        const entryCloid = venueClientOrderId(venueId, entryKey);
        const stopCloid = venueClientOrderId(venueId, stopKey);
        const tpCloid = venueClientOrderId(venueId, tpKey);

        const price = parseAmount(mkt.price);
        const stopPx = parseAmount(mkt.stopBelow);
        const tpPx = parseAmount(mkt.tpAbove);
        const amount = parseAmount(mkt.size);
        const tpHit = i % 2 === 0;

        const entrySeq = orderSeq++;
        const stopSeq = orderSeq++;
        const tpSeq = orderSeq++;

        const entryOrder = buildOrderObj({
          epoch,
          no,
          seq: entrySeq,
          cloid: entryCloid,
          symbol: mkt.symbol,
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price,
          amount,
          status: 'filled',
          origin: 'user',
        });
        const stopOrder = buildOrderObj({
          epoch,
          no,
          seq: stopSeq,
          cloid: stopCloid,
          symbol: mkt.symbol,
          side: 'sell',
          type: 'market',
          timeInForce: 'IOC',
          price: stopPx,
          amount,
          status: tpHit ? 'canceled' : 'filled',
          reduceOnly: true,
          cancelReason: tpHit ? 'linked' : null,
          origin: 'stop',
          parentClientOrderId: entryCloid,
          trigger: {
            price: stopPx,
            source: 'mark',
            role: 'stop_loss',
            state: tpHit ? 'waiting' : 'triggered',
            triggeredAt: tpHit ? null : new Date(atMs + 15 * MINUTE_MS),
            failure: null,
          },
        });
        const tpOrder = buildOrderObj({
          epoch,
          no,
          seq: tpSeq,
          cloid: tpCloid,
          symbol: mkt.symbol,
          side: 'sell',
          type: 'market',
          timeInForce: 'IOC',
          price: tpPx,
          amount,
          status: tpHit ? 'filled' : 'canceled',
          reduceOnly: true,
          cancelReason: tpHit ? null : 'linked',
          origin: 'take_profit',
          parentClientOrderId: entryCloid,
          trigger: {
            price: tpPx,
            source: 'mark',
            role: 'take_profit',
            state: tpHit ? 'triggered' : 'waiting',
            triggeredAt: tpHit ? new Date(atMs + 15 * MINUTE_MS) : null,
            failure: null,
          },
        });

        insOrder.run(
          no,
          entryCloid,
          0,
          atMs,
          entrySeq,
          freezeCodec({ seq: entrySeq, placedAt: atDate, builderFee: builderFeeObj, parent: null, order: entryOrder }),
        );
        insOrder.run(
          no,
          stopCloid,
          0,
          atMs,
          stopSeq,
          freezeCodec({
            seq: stopSeq,
            placedAt: atDate,
            builderFee: null,
            parent: { cloid: entryCloid, live: false },
            order: stopOrder,
          }),
        );
        insOrder.run(
          no,
          tpCloid,
          0,
          atMs,
          tpSeq,
          freezeCodec({
            seq: tpSeq,
            placedAt: atDate,
            builderFee: null,
            parent: { cloid: entryCloid, live: false },
            order: tpOrder,
          }),
        );

        recordedOrderCloids.push({ cloid: entryCloid, mkt, side: 'buy', price, amount, atMs });
        recordedOrderCloids.push({
          cloid: tpHit ? tpCloid : stopCloid,
          mkt,
          side: 'sell',
          price: tpHit ? tpPx : stopPx,
          amount,
          atMs: atMs + 15 * MINUTE_MS,
        });

        const entryIntent = {
          kind: 'place_order',
          symbol: mkt.symbol,
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price,
          amount,
          reduceOnly: false,
          clientOrderKey: entryKey,
          builderFee: builderFeeObj,
        };
        const stopIntent = {
          kind: 'place_order',
          symbol: mkt.symbol,
          side: 'sell',
          type: 'market',
          timeInForce: 'IOC',
          price: stopPx,
          amount,
          reduceOnly: true,
          trigger: { price: stopPx, source: 'mark', role: 'stop_loss' },
          parentClientOrderKey: entryKey,
          clientOrderKey: stopKey,
          builderFee: null,
        };
        const tpIntent = {
          kind: 'place_order',
          symbol: mkt.symbol,
          side: 'sell',
          type: 'market',
          timeInForce: 'IOC',
          price: tpPx,
          amount,
          reduceOnly: true,
          trigger: { price: tpPx, source: 'mark', role: 'take_profit' },
          parentClientOrderKey: entryKey,
          clientOrderKey: tpKey,
          builderFee: null,
        };
        const intent = { kind: 'place_orders', actionKey, orders: [entryIntent, stopIntent, tpIntent] };
        const nonce = String(atMs * 10 + 2);
        const prepared = buildPgPreparedAction({
          venueId,
          owner: trader.owner,
          signer: agentSigner,
          intent,
          nonce,
          cloid: entryCloid,
          builderFee: builderFeeObj,
          preparedAt: atDate,
        });
        pgActions.push({
          userId: trader.userId,
          businessKey: actionKey,
          venueId,
          kind: 'place_orders',
          prepared,
          digest: prepared.digest,
          signature: { digest: prepared.digest, signature: `0x${'22'.repeat(65)}`, signedBy: agentSigner.address },
          lastOutcome: {
            definite: true,
            accepted: true,
            venueRef: null,
            order: null,
            legs: [
              { definite: true, accepted: true, venueRef: entryOrder.venueOrderId, order: entryOrder, asOf: atDate },
              { definite: true, accepted: true, venueRef: stopOrder.venueOrderId, order: waitingAtSubmit(stopOrder), asOf: atDate },
              { definite: true, accepted: true, venueRef: tpOrder.venueOrderId, order: waitingAtSubmit(tpOrder), asOf: atDate },
            ],
            asOf: atDate,
          },
          createdAt: atDate,
          isPrimary,
        });
      }

      // 3. Extra standalone historical orders on primary (brings SQLite historical orders to 1,800)
      if (isPrimary) {
        for (let i = 0; i < PRIMARY_SEED.extraHistoryOrders; i += 1) {
          const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
          const atMs = nowMs - 80 * DAY_MS + Math.floor((i * 79 * DAY_MS) / PRIMARY_SEED.extraHistoryOrders);
          const atDate = new Date(atMs);
          const key = `bench:hist:${trader.owner}:${i}`;
          const cloid = venueClientOrderId(venueId, key);
          const side = i % 2 === 0 ? 'buy' : 'sell';
          const price = parseAmount(mkt.price);
          const amount = parseAmount(mkt.size);
          const seq = orderSeq++;
          const orderObj = buildOrderObj({
            epoch,
            no,
            seq,
            cloid,
            symbol: mkt.symbol,
            side,
            type: 'limit',
            timeInForce: 'GTC',
            price,
            amount,
            status: 'filled',
          });
          insOrder.run(
            no,
            cloid,
            0,
            atMs,
            seq,
            freezeCodec({ seq, placedAt: atDate, builderFee: builderFeeObj, parent: null, order: orderObj }),
          );
          recordedOrderCloids.push({ cloid, mkt, side, price, amount, atMs });
        }

        // 4. Eight live resting orders on primary (4 far-from-mark limits + 4 active stops/targets)
        const liveSpecs = [
          {
            key: `bench:live:${trader.owner}:btc-bid`,
            symbol: 'BTC-PERP',
            side: 'buy',
            type: 'limit',
            tif: 'GTC',
            price: '52000',
            amount: '0.02',
            reduceOnly: false,
            origin: 'user',
          },
          {
            key: `bench:live:${trader.owner}:btc-ask`,
            symbol: 'BTC-PERP',
            side: 'sell',
            type: 'limit',
            tif: 'GTC',
            price: '68000',
            amount: '0.02',
            reduceOnly: false,
            origin: 'user',
          },
          {
            key: `bench:live:${trader.owner}:eth-bid`,
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            tif: 'GTC',
            price: '2500',
            amount: '0.5',
            reduceOnly: false,
            origin: 'user',
          },
          {
            key: `bench:live:${trader.owner}:sol-bid`,
            symbol: 'SOL-PERP',
            side: 'buy',
            type: 'limit',
            tif: 'GTC',
            price: '120',
            amount: '5',
            reduceOnly: false,
            origin: 'user',
          },
          {
            key: `protection:${trader.owner}:stop_loss:bench-btc-sl`,
            symbol: 'BTC-PERP',
            side: 'sell',
            type: 'market',
            tif: 'IOC',
            price: '53000',
            amount: '0.15',
            reduceOnly: true,
            origin: 'stop',
            trigger: { price: parseAmount('54000'), source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
          },
          {
            key: `protection:${trader.owner}:take_profit:bench-btc-tp`,
            symbol: 'BTC-PERP',
            side: 'sell',
            type: 'market',
            tif: 'IOC',
            price: '65000',
            amount: '0.15',
            reduceOnly: true,
            origin: 'take_profit',
            trigger: {
              price: parseAmount('66000'),
              source: 'mark',
              role: 'take_profit',
              state: 'waiting',
              triggeredAt: null,
              failure: null,
            },
          },
          {
            key: `protection:${trader.owner}:stop_loss:bench-eth-sl`,
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'market',
            tif: 'IOC',
            price: '3500',
            amount: '2.5',
            reduceOnly: true,
            origin: 'stop',
            trigger: { price: parseAmount('3400'), source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
          },
          {
            key: `protection:${trader.owner}:stop_loss:bench-sol-sl`,
            symbol: 'SOL-PERP',
            side: 'sell',
            type: 'market',
            tif: 'IOC',
            price: '125',
            amount: '40',
            reduceOnly: true,
            origin: 'stop',
            trigger: { price: parseAmount('130'), source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
          },
        ];
        for (const [liveIdx, spec] of liveSpecs.entries()) {
          const cloid = venueClientOrderId(venueId, spec.key);
          const seq = orderSeq++;
          const placedAt = new Date(nowMs - 2 * HOUR_MS + liveIdx * 1_000);
          const orderObj = buildOrderObj({
            epoch,
            no,
            seq,
            cloid,
            symbol: spec.symbol,
            side: spec.side,
            type: spec.type,
            timeInForce: spec.tif,
            price: parseAmount(spec.price),
            amount: parseAmount(spec.amount),
            status: 'open',
            reduceOnly: spec.reduceOnly,
            origin: spec.origin,
            trigger: spec.trigger,
          });
          insOrder.run(
            no,
            cloid,
            1,
            placedAt.getTime(),
            seq,
            freezeCodec({ seq, placedAt, builderFee: null, parent: null, order: orderObj }),
          );
          // Also record the 4 live venue stops/targets in Postgres so GET /venue/protections returns armed protections too.
          if (spec.trigger) {
            const intent = {
              kind: 'place_order',
              symbol: spec.symbol,
              side: spec.side,
              type: spec.type,
              timeInForce: spec.tif,
              price: parseAmount(spec.price),
              amount: parseAmount(spec.amount),
              reduceOnly: true,
              trigger: { price: spec.trigger.price, source: spec.trigger.source, role: spec.trigger.role },
              clientOrderKey: spec.key,
              builderFee: null,
            };
            const nonce = String(placedAt.getTime() * 10 + 4 + liveIdx);
            const prepared = buildPgPreparedAction({
              venueId,
              owner: trader.owner,
              signer: agentSigner,
              intent,
              nonce,
              cloid,
              builderFee: null,
              preparedAt: placedAt,
            });
            pgActions.push({
              userId: trader.userId,
              businessKey: spec.key,
              venueId,
              kind: 'place_order',
              prepared,
              digest: prepared.digest,
              signature: { digest: prepared.digest, signature: `0x${'44'.repeat(65)}`, signedBy: agentSigner.address },
              lastOutcome: { definite: true, accepted: true, venueRef: orderObj.venueOrderId, order: orderObj, asOf: placedAt },
              createdAt: placedAt,
              isPrimary,
            });
          }
        }
      }

      // 5. Fills (spread evenly across 90 days so both since=7d and since=1970 return large sets)
      const fillSpanMs = 89 * DAY_MS;
      for (let i = 0; i < cfg.fills; i += 1) {
        const ref = recordedOrderCloids[i % recordedOrderCloids.length];
        const atMs = nowMs - fillSpanMs + Math.floor((i * fillSpanMs) / Math.max(1, cfg.fills));
        const fillSeq = i + 1;
        const fillObj = {
          fillId: `${epoch}:${no}:f:${fillSeq}`,
          venueClientOrderId: ref.cloid,
          symbol: ref.mkt.symbol,
          side: ref.side,
          price: ref.price,
          amount: ref.amount,
          role: i % 3 === 0 ? 'maker' : 'taker',
          venueFee: parseAmount('0.21'),
          builderFee: parseAmount('0.03'),
          feeAsset: 'USDC',
          realisedPnl: i % 2 === 0 ? parseAmount('14.5') : -parseAmount('8.25'),
          filledAt: new Date(atMs),
          positionBefore: 0n,
        };
        insFill.run(no, fillSeq, atMs, freezeCodec(fillObj));
      }

      // 6. Copied past_fills + past_fundings on primary (91..120 days ago, read on since=1970&origins=true)
      if (isPrimary) {
        for (let i = 0; i < PRIMARY_SEED.pastFills; i += 1) {
          const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
          const atMs = nowMs - 120 * DAY_MS + Math.floor((i * 29 * DAY_MS) / PRIMARY_SEED.pastFills);
          const fillObj = {
            fillId: `past:${no}:${i + 1}`,
            venueClientOrderId: null,
            symbol: mkt.symbol,
            side: i % 2 === 0 ? 'buy' : 'sell',
            price: parseAmount(mkt.price),
            amount: parseAmount(mkt.size),
            role: 'taker',
            venueFee: parseAmount('0.18'),
            builderFee: 0n,
            feeAsset: 'USDC',
            realisedPnl: i % 2 === 0 ? parseAmount('9.1') : -parseAmount('4.3'),
            filledAt: new Date(atMs),
            positionBefore: 0n,
          };
          insPastFill.run(no, i + 1, freezeCodec(fillObj));
        }
        for (let i = 0; i < PRIMARY_SEED.pastFundings; i += 1) {
          const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
          const periodMs = hourNow - (91 * 24 + PRIMARY_SEED.pastFundings - i) * HOUR_MS;
          const fundingObj = {
            paymentId: `past-funding:${mkt.symbol}:${periodMs}`,
            symbol: mkt.symbol,
            side: i % 2 === 0 ? 'long' : 'short',
            size: parseAmount(mkt.size),
            markPrice: parseAmount(mkt.price),
            rate: parseAmount('0.0000125'),
            amount: i % 2 === 0 ? -parseAmount('0.12') : parseAmount('0.11'),
            asset: 'USDC',
            periodAt: new Date(periodMs),
          };
          insPastFunding.run(no, i + 1, freezeCodec(fundingObj));
        }
      }

      // 7. Hourly funding payments (spread across recent hours & 90 days)
      for (let i = 0; i < cfg.fundings; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const hoursBack = Math.max(1, cfg.fundings - i);
        const periodMs = hourNow - hoursBack * HOUR_MS;
        const paymentId = `funding:${mkt.symbol}:${periodMs}:${i}`;
        const fundingObj = {
          paymentId,
          symbol: mkt.symbol,
          side: i % 2 === 0 ? 'long' : 'short',
          size: parseAmount(mkt.size),
          markPrice: parseAmount(mkt.price),
          rate: parseAmount('0.0000125'),
          amount: i % 2 === 0 ? -parseAmount('0.15') : parseAmount('0.14'),
          asset: 'USDC',
          periodAt: new Date(periodMs),
        };
        insFunding.run(no, paymentId, periodMs, freezeCodec(fundingObj));
      }

      // 8. Equity history points (raw bigint strings in SQLite `points`, matching store.ts)
      const pointSpanMs = 89 * DAY_MS;
      const baseValue = targetBooked;
      for (let i = 0; i < cfg.points; i += 1) {
        const atMs = nowMs - pointSpanMs + Math.floor((i * pointSpanMs) / Math.max(1, cfg.points));
        const wave = BigInt(Math.round(Math.sin(i / 45) * 1800 + (i / cfg.points) * 4200)) * 10n ** 18n;
        const val = baseValue + wave;
        insPoint.run(no, atMs, val.toString(), wave.toString());
      }

      // 9. Withdrawals (SQLite completed withdrawals + matching Postgres `withdraw` actions)
      const wdSpanMs = 80 * DAY_MS;
      for (let i = 0; i < cfg.withdrawals; i += 1) {
        const atMs = nowMs - wdSpanMs + Math.floor((i * wdSpanMs) / Math.max(1, cfg.withdrawals));
        const atDate = new Date(atMs);
        const nonce = String(atMs * 10 + 3 + i);
        const wdKey = `bench:wd:${trader.owner}:${i}`;
        const amount = parseAmount('250');
        const txHash = sha256Hex(`bench:wd:tx:${no}:${nonce}`);
        insWithdrawal.run(
          no,
          nonce,
          0,
          atMs,
          freezeCodec({
            nonce,
            asset: 'USDC',
            amount,
            destination: trader.owner,
            status: 'done',
            fee: { known: true, value: 0n },
            networkFee: { known: true, value: parseAmount('1') },
            requestedAt: atDate,
            leftAt: atDate,
            arrivedAt: new Date(atMs + 10_000),
            arrivalSeconds: 10,
            txHash,
          }),
        );

        const intent = {
          kind: 'withdraw',
          withdrawalKey: wdKey,
          asset: 'USDC',
          amount,
          destination: trader.owner,
        };
        const prepared = buildPgPreparedAction({
          venueId,
          owner: trader.owner,
          signer: ownerSigner,
          intent,
          nonce,
          cloid: null,
          builderFee: null,
          preparedAt: atDate,
        });
        pgActions.push({
          userId: trader.userId,
          businessKey: wdKey,
          venueId,
          kind: 'withdraw',
          prepared,
          digest: prepared.digest,
          signature: { digest: prepared.digest, signature: `0x${'33'.repeat(65)}`, signedBy: ownerSigner.address },
          lastOutcome: { definite: true, accepted: true, venueRef: nonce, order: null, asOf: atDate },
          createdAt: atDate,
          isPrimary,
        });
      }

      const historicalOrderCount = cfg.placeOrderActions + cfg.placeOrdersActions * 3 + (isPrimary ? PRIMARY_SEED.extraHistoryOrders : 0);
      if (isPrimary) {
        summary.primary.historicalOrders = historicalOrderCount;
        summary.primary.fills = cfg.fills;
        summary.primary.pastFills = PRIMARY_SEED.pastFills;
        summary.primary.fundings = cfg.fundings;
        summary.primary.pastFundings = PRIMARY_SEED.pastFundings;
        summary.primary.points = cfg.points;
        summary.primary.withdrawals = cfg.withdrawals;
      } else {
        summary.loadAccounts.totalHistoricalOrders += historicalOrderCount;
        summary.loadAccounts.totalFills += cfg.fills;
        summary.loadAccounts.totalFundings += cfg.fundings;
        summary.loadAccounts.totalPoints += cfg.points;
        summary.loadAccounts.totalWithdrawals += cfg.withdrawals;
      }
    };

    db.exec('BEGIN IMMEDIATE');
    try {
      seedOneAccount(primary, true);
      for (const trader of loadTraders) seedOneAccount(trader, false);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    db.close();
  }

  // Strictly verify PracticeStore.load() accounting invariants before restarting test-venue!
  const verifyStore = new PracticeStore(sqliteFile);
  try {
    const loaded = verifyStore.load();
    expect(loaded.length, 'PracticeStore.load() returned all seeded accounts').toBeGreaterThanOrEqual(1 + loadTraders.length);
  } finally {
    verifyStore.close();
  }

  return { pgActions, summary };
}

function seedTradePostgres({ pgActions, stateDir }) {
  const secrets = JSON.parse(fs.readFileSync(path.join(stateDir, 'secrets.json'), 'utf8'));
  const pgBin = localPgBin();
  const lines = ['BEGIN;'];
  const batchSize = 100;
  for (let start = 0; start < pgActions.length; start += batchSize) {
    const chunk = pgActions.slice(start, start + batchSize);
    const values = chunk
      .map((a) => {
        const iso = a.createdAt.toISOString();
        const prepJson = JSON.stringify(encodeVenueWire(a.prepared));
        const sigJson = JSON.stringify(encodeVenueWire(a.signature));
        const outJson = JSON.stringify(encodeVenueWire(a.lastOutcome));
        return `(${sqlQuote(a.userId)}, ${sqlQuote(a.businessKey)}, ${sqlQuote(a.venueId)}, ${sqlQuote(a.kind)}, ${sqlQuote(prepJson)}::jsonb, ${sqlQuote(a.digest)}, ${sqlQuote(sigJson)}::jsonb, ${sqlQuote(outJson)}::jsonb, ${sqlQuote(iso)}::timestamptz, ${sqlQuote(iso)}::timestamptz, ${sqlQuote(iso)}::timestamptz)`;
      })
      .join(',\n');
    lines.push(
      `INSERT INTO trade.user_venue_actions (user_id, business_key, venue_id, kind, prepared, digest, signature, last_outcome, created_at, signed_at, submitted_at) VALUES\n${values}\nON CONFLICT (user_id, business_key) DO NOTHING;`,
    );
  }
  lines.push('COMMIT;');

  execFileSync(`${pgBin}/psql`, ['-X', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: lines.join('\n'),
    encoding: 'utf8',
    env: {
      ...process.env,
      PGHOST: '127.0.0.1',
      PGPORT: String(STACK_PORTS.postgres),
      PGUSER: 'svc_trade',
      PGPASSWORD: secrets.pgService,
      PGDATABASE: DB_NAME,
    },
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });

  const primaryCounts = { placeOrder: 0, placeOrders: 0, withdraw: 0 };
  let loadTotal = 0;
  for (const a of pgActions) {
    if (!a.isPrimary) {
      loadTotal += 1;
      continue;
    }
    if (a.kind === 'place_order') primaryCounts.placeOrder += 1;
    else if (a.kind === 'place_orders') primaryCounts.placeOrders += 1;
    else if (a.kind === 'withdraw') primaryCounts.withdraw += 1;
  }
  return { primary: primaryCounts, loadAccounts: { total: loadTotal }, totalInserted: pgActions.length };
}

// ── Order execution helper (Road 1 & Road 3) ──

async function placeSessionOrder({ trader, symbol, side, price, amount, clientOrderKey, timeoutMs = 20_000 }) {
  const totalStart = performance.now();
  const reviewedAt = new Date().toISOString();

  const prep = await timedFetch(`${EDGE}/api/v1/venue/prepare`, {
    method: 'POST',
    token: trader.token,
    timeoutMs,
    body: {
      owner: trader.owner,
      subAccount: null,
      signer: { role: 'agent', address: trader.sessionAddress },
      reviewedAt,
      intent: {
        kind: 'place_order',
        symbol,
        side,
        type: 'limit',
        timeInForce: 'IOC',
        price,
        amount,
        reduceOnly: false,
        clientOrderKey,
      },
    },
  });
  if (!prep.ok) {
    return {
      ok: false,
      stage: 'prepare',
      prepareMs: prep.ms,
      signMs: null,
      submitMs: null,
      totalMs: performance.now() - totalStart,
      timedOut: prep.timedOut,
      error: prep.error,
    };
  }

  const signStart = performance.now();
  const signature = await signPrepared(trader.sessionKey, prep.body.prepared);
  const signMs = performance.now() - signStart;

  const sub = await timedFetch(`${EDGE}/api/v1/venue/submit`, {
    method: 'POST',
    token: trader.token,
    timeoutMs,
    body: { actionKey: prep.body.actionKey, signature },
  });
  const totalMs = performance.now() - totalStart;
  const accepted = sub.ok && sub.body?.outcome?.definite === true && sub.body?.outcome?.accepted === true;
  return {
    ok: accepted,
    stage: accepted ? 'ok' : 'submit',
    prepareMs: prep.ms,
    signMs,
    submitMs: sub.ms,
    totalMs,
    timedOut: sub.timedOut,
    error: accepted ? null : (sub.error ?? JSON.stringify(sub.body?.outcome ?? sub.body).slice(0, 240)),
  };
}

// ── Background load: 25 concurrent HTTP loops + 12 live svc-ws multiplexed streams ──

function buildTogetherUrl(paths) {
  return `${EDGE}/api/v1/together?${paths.map((p) => `ask=${encodeURIComponent(p)}`).join('&')}`;
}

async function startBackgroundLoad({ loadTraders, wsUrl, since7d }) {
  let stopping = false;
  const startedAt = performance.now();

  const endpointStats = new Map();
  const ensureEp = (name) => {
    let entry = endpointStats.get(name);
    if (!entry) {
      entry = { total: 0, ok: 0, failed: 0, rateLimited429: 0, timeouts: 0, slow5000ms: 0, ms: [] };
      endpointStats.set(name, entry);
    }
    return entry;
  };
  const totals = { total: 0, ok: 0, failed: 0, rateLimited429: 0, timeouts: 0, slow5000ms: 0 };

  // WebSocket state shared across all 12 background WS clients + Road 2 probes
  const wsMetrics = {
    connected: 0,
    totalBookFrames: 0,
    totalTradeFrames: 0,
    totalCandleFrames: 0,
    totalMarksLiveFrames: 0,
    totalMarksUnavailableFrames: 0,
    wsErrors: 0,
    wsCloses: 0,
    marksAckOk: 0,
    marksAckErrors: 0,
    marksStatusSamples: [],
  };
  const bookFrameListeners = new Set();
  const sockets = [];

  const openBgWs = (index) =>
    // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- bounded connect timeout for 12 background load WS sockets
    new Promise((resolve) => {
      const ws = new WebSocket(wsUrl);
      sockets.push(ws);
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve(ws);
        }
      };
      const openTimer = setTimeout(done, 8_000);

      ws.addEventListener('open', () => {
        wsMetrics.connected += 1;
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            id: `bg-${index}`,
            channels: [
              { ch: 'book', market: 'BTC-PERP' },
              { ch: 'trades', market: 'BTC-PERP' },
              { ch: 'candles', market: 'BTC-PERP', interval: '1m' },
              { ch: 'marks' },
            ],
          }),
        );
      });

      ws.addEventListener('message', (event) => {
        const recvAt = performance.now();
        let msg;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (msg.op === 'ack' && msg.id === `bg-${index}`) {
          const marksRes = Array.isArray(msg.results) ? msg.results.find((r) => r.ch === 'marks') : null;
          if (marksRes?.ok) wsMetrics.marksAckOk += 1;
          else if (marksRes) {
            wsMetrics.marksAckErrors += 1;
            if (wsMetrics.marksStatusSamples.length < 5) wsMetrics.marksStatusSamples.push(marksRes);
          }
          clearTimeout(openTimer);
          done();
          return;
        }
        if (msg.op === 'error') {
          wsMetrics.wsErrors += 1;
          if (msg.ch === 'marks' && wsMetrics.marksStatusSamples.length < 5) wsMetrics.marksStatusSamples.push(msg);
          return;
        }
        if (msg.ch === 'book') {
          wsMetrics.totalBookFrames += 1;
          for (const listener of bookFrameListeners) listener(index, msg.data, recvAt);
        } else if (msg.ch === 'trades') {
          wsMetrics.totalTradeFrames += 1;
        } else if (msg.ch === 'candles') {
          wsMetrics.totalCandleFrames += 1;
        } else if (msg.ch === 'marks') {
          if (msg.data?.type === 'snapshot' || msg.data?.type === 'update') {
            wsMetrics.totalMarksLiveFrames += 1;
          } else if (msg.data?.type === 'status') {
            wsMetrics.totalMarksUnavailableFrames += 1;
            if (wsMetrics.marksStatusSamples.length < 5) wsMetrics.marksStatusSamples.push(msg.data);
          }
        }
      });

      ws.addEventListener('error', () => {
        wsMetrics.wsErrors += 1;
        clearTimeout(openTimer);
        done();
      });
      ws.addEventListener('close', () => {
        wsMetrics.wsCloses += 1;
        clearTimeout(openTimer);
        done();
      });
    });

  await Promise.all(loadTraders.map((_, i) => openBgWs(i)));

  // 25 concurrent HTTP load loops paced to ~180ms/req (~66 req/s total across 12 workers, staying
  // under Edge's 6,000 req/60s loopback IP cap on both baseline and 10x-optimized runs).
  const PACING_MS = 180;
  const runWorker = async (trader, workerIdx) => {
    const owner = trader.owner;
    const togetherUrl = buildTogetherUrl([
      `/api/v1/venue/positions?owner=${owner}`,
      `/api/v1/venue/balances?owner=${owner}`,
      `/api/v1/venue/account-summary?owner=${owner}`,
      `/api/v1/venue/orders/open?owner=${owner}`,
      `/api/v1/venue/markets`,
      `/api/v1/venue/session?owner=${owner}`,
    ]);
    const routes = [
      ['together', togetherUrl],
      ['protections', `${EDGE}/api/v1/venue/protections?owner=${owner}`],
      ['fills', `${EDGE}/api/v1/venue/fills?owner=${owner}&since=${encodeURIComponent(since7d)}&origins=true`],
      ['ordersOpen', `${EDGE}/api/v1/venue/orders/open?owner=${owner}`],
      ['accountSummary', `${EDGE}/api/v1/venue/account-summary?owner=${owner}`],
      ['accountHistory', `${EDGE}/api/v1/venue/account-history?owner=${owner}&range=all`],
      ['markets', `${EDGE}/api/v1/venue/markets`],
      ['withdrawals', `${EDGE}/api/v1/venue/withdrawals?owner=${owner}`],
    ];
    let step = workerIdx;
    while (!stopping) {
      const [name, url] = routes[step % routes.length];
      step += 1;
      const res = await timedFetch(url, { token: trader.token, timeoutMs: 20_000 });
      const ep = ensureEp(name);
      totals.total += 1;
      ep.total += 1;
      if (res.ok) {
        totals.ok += 1;
        ep.ok += 1;
        ep.ms.push(res.ms);
      } else {
        totals.failed += 1;
        ep.failed += 1;
        if (res.status === 429) {
          totals.rateLimited429 += 1;
          ep.rateLimited429 += 1;
        }
        if (res.timedOut) {
          totals.timeouts += 1;
          ep.timeouts += 1;
        }
      }
      if (res.ms >= 5_000) {
        totals.slow5000ms += 1;
        ep.slow5000ms += 1;
      }
      const wait = Math.max(40, PACING_MS - res.ms);
      if (!stopping) await pause(wait);
    }
  };

  const loopPromises = loadTraders.map((trader, idx) => runWorker(trader, idx));

  return {
    wsMetrics,
    addBookListener: (fn) => {
      bookFrameListeners.add(fn);
      return () => bookFrameListeners.delete(fn);
    },
    async stop() {
      stopping = true;
      await Promise.race([Promise.allSettled(loopPromises), pause(10_000)]);
      for (const ws of sockets) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      }
      const durationMs = round2(performance.now() - startedAt);
      const byEndpoint = {};
      for (const [name, ep] of endpointStats) {
        byEndpoint[name] = {
          total: ep.total,
          ok: ep.ok,
          failed: ep.failed,
          rateLimited429: ep.rateLimited429,
          timeouts: ep.timeouts,
          slow5000ms: ep.slow5000ms,
          ...summarizeSamples(ep.ms, { errors: ep.failed, timeouts: ep.timeouts, slow5000ms: ep.slow5000ms }),
        };
      }
      return {
        workers: loadTraders.length,
        durationMs,
        ...totals,
        errorRate: totals.total > 0 ? round2((totals.failed / totals.total) * 100) : 0,
        byEndpoint,
        ws: { ...wsMetrics },
      };
    },
  };
}

// ── Road 2: WS Cold Subscribe, Warm Tick Latency, Cadence, Marks & HTTP Price Reads ──

async function measureColdBookSubscribe(wsUrl, market, idx, timeoutMs = 15_000) {
  // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- bounded timeout measuring cold WS L2 book snapshot latency
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    let subAt = 0;
    let finished = false;
    const finish = (out) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(out);
    };
    const timer = setTimeout(() => {
      finish({
        ok: false,
        timedOut: true,
        ms: subAt ? performance.now() - subAt : timeoutMs,
        error: `timeout waiting for ${market} snapshot`,
      });
    }, timeoutMs);

    ws.addEventListener('open', () => {
      subAt = performance.now();
      ws.send(JSON.stringify({ op: 'subscribe', id: `cold-${idx}`, channels: [{ ch: 'book', market }] }));
    });
    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg.ch === 'book' && msg.data?.type === 'snapshot' && msg.market === market) {
        finish({ ok: true, timedOut: false, ms: performance.now() - subAt, error: null });
      } else if (msg.op === 'error' && msg.ch === 'book') {
        finish({ ok: false, timedOut: false, ms: performance.now() - subAt, error: `${msg.code}: ${msg.message}` });
      } else if (msg.op === 'ack' && Array.isArray(msg.results)) {
        const failed = msg.results.find((r) => !r.ok);
        if (failed) finish({ ok: false, timedOut: false, ms: performance.now() - subAt, error: `${failed.code}: ${failed.message}` });
      }
    });
    ws.addEventListener('error', () => {
      finish({ ok: false, timedOut: false, ms: subAt ? performance.now() - subAt : 0, error: `ws error on ${market}` });
    });
  });
}

async function measureRoad2({ primary, bgLoad, wsUrl, allMarkets }) {
  // 2A. Cold L2 book WS subscribe latency on 15 fresh listed markets (excluding BTC-PERP which bgLoad holds warm)
  const coldCandidates = allMarkets
    .filter((m) => m.kind === 'perpetual' && m.status === 'trading' && m.symbol !== 'BTC-PERP')
    .map((m) => m.symbol)
    .slice(0, ROAD2_COLD_MARKETS);

  const coldSamples = [];
  let coldErrors = 0;
  let coldTimeouts = 0;
  const coldErrorSamples = [];
  for (let i = 0; i < coldCandidates.length; i += 1) {
    const res = await measureColdBookSubscribe(wsUrl, coldCandidates[i], i);
    if (res.ok) coldSamples.push(res.ms);
    else {
      coldErrors += 1;
      if (res.timedOut) coldTimeouts += 1;
      if (coldErrorSamples.length < 5) coldErrorSamples.push(`${coldCandidates[i]}: ${res.error}`);
    }
  }

  // 2B. Warm L2 book end-to-end tick latency via POST /test/set-mark across all 25 concurrent WS clients
  // Steps of $50 avoid any overlap with testRealMarket's 20-level ($1 step, +-20) book.
  const tickPrices = [60050, 60100, 60150, 60200, 60150, 60100, 60050, 60000, 59950, 60000].slice(0, ROAD2_TICK_MOVES);
  const tickLatencies = [];
  const expectedDeliveries = tickPrices.length * LOAD_WORKERS;
  let receivedDeliveries = 0;

  for (const targetPx of tickPrices) {
    const wantBid = String(targetPx - 1);
    const wantAsk = String(targetPx + 1);
    const seenClients = new Set();
    let sentAt = 0;
    let resolveAll;
    const allGot = new Promise((r) => {
      resolveAll = r;
    });

    const unsub = bgLoad.addBookListener((clientIdx, data, recvAt) => {
      if (!sentAt || seenClients.has(clientIdx)) return;
      const bids = Array.isArray(data?.bids) ? data.bids : [];
      const asks = Array.isArray(data?.asks) ? data.asks : [];
      const matched = bids.some(([px, sz]) => px === wantBid && sz !== '0') || asks.some(([px, sz]) => px === wantAsk && sz !== '0');
      if (!matched) return;
      seenClients.add(clientIdx);
      receivedDeliveries += 1;
      tickLatencies.push(Math.max(0, recvAt - sentAt));
      if (seenClients.size >= LOAD_WORKERS) resolveAll();
    });

    sentAt = performance.now();
    const markedAt = Date.now(),
      prior = tickLatencies.length;
    const moved = await timedFetch(`${TEST_VENUE}/test/set-mark`, {
      method: 'POST',
      body: { symbol: 'BTC-PERP', price: String(targetPx) },
      timeoutMs: 5_000,
    });
    expect(moved.ok, `set-mark ${targetPx}: ${moved.error}`).toBe(true);
    await Promise.race([allGot, pause(2_500)]);
    console.log(
      'FANOUT_PATH',
      JSON.stringify({ markedAt, bid: wantBid, command: round2(moved.ms), ...summarizeSamples(tickLatencies.slice(prior)) }),
    );
    unsub();
    // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- spacing between consecutive set-mark price ticks
    await pause(150);
  }

  // 2C. Natural warm L2 book arrival cadence across the 25 concurrent WS clients over a 5s window
  const lastAtByClient = new Map();
  const cadenceSamples = [];
  const unsubCadence = bgLoad.addBookListener((clientIdx, _data, recvAt) => {
    const prev = lastAtByClient.get(clientIdx);
    if (prev !== undefined) cadenceSamples.push(recvAt - prev);
    lastAtByClient.set(clientIdx, recvAt);
  });
  await pause(ROAD2_CADENCE_WINDOW_MS);
  unsubCadence();

  // 2D. HTTP price reads under load
  const measureHttp = async (url, { token = null } = {}) => {
    const ms = [];
    let errors = 0;
    let timeouts = 0;
    let bytesSum = 0;
    let firstBody = null;
    for (let i = 0; i < ROAD2_HTTP_ITERS; i += 1) {
      const res = await timedFetch(url, { token, timeoutMs: 20_000 });
      if (res.ok) {
        ms.push(res.ms);
        bytesSum += res.bytes;
        if (firstBody === null) firstBody = res.body;
      } else {
        errors += 1;
        if (res.timedOut) timeouts += 1;
      }
    }
    return {
      stats: summarizeSamples(ms, {
        errors,
        timeouts,
        extra: { avgBytes: ms.length ? Math.round(bytesSum / ms.length) : 0 },
      }),
      firstBody,
    };
  };

  const marketsRead = await measureHttp(`${EDGE}/api/v1/venue/markets`, { token: primary.token });
  const tickersRead = await measureHttp(`${EDGE}/api/v1/venue/tickers`);
  const dayLinesInput = encodeURIComponent(JSON.stringify({ every: '1h' }));
  const dayLinesRead = await measureHttp(`${EDGE}/api/trade/trpc/facts.dayLines?input=${dayLinesInput}`);

  return {
    coldBookSubMs: summarizeSamples(coldSamples, {
      errors: coldErrors,
      timeouts: coldTimeouts,
      extra: { marketsTested: coldCandidates.length, errorSamples: coldErrorSamples },
    }),
    warmBookTickLatencyMs: summarizeSamples(tickLatencies, {
      extra: {
        ticksSent: tickPrices.length,
        expectedDeliveries,
        receivedDeliveries,
        missedDeliveries: expectedDeliveries - receivedDeliveries,
      },
    }),
    warmBookCadenceMs: summarizeSamples(cadenceSamples, {
      extra: { windowMs: ROAD2_CADENCE_WINDOW_MS, clients: LOAD_WORKERS },
    }),
    marksChannel: {
      subscribers: LOAD_WORKERS,
      ackOk: bgLoad.wsMetrics.marksAckOk,
      ackErrors: bgLoad.wsMetrics.marksAckErrors,
      liveFrames: bgLoad.wsMetrics.totalMarksLiveFrames,
      unavailableFrames: bgLoad.wsMetrics.totalMarksUnavailableFrames,
      statusSamples: bgLoad.wsMetrics.marksStatusSamples,
    },
    httpPriceReads: {
      markets: marketsRead.stats,
      tickers: tickersRead.stats,
      dayLines: {
        ...dayLinesRead.stats,
        kept: dayLinesRead.firstBody?.result?.data?.kept ?? null,
        lineCount: Object.keys(dayLinesRead.firstBody?.result?.data?.lines ?? {}).length,
      },
    },
  };
}

// ── Road 3: Post-trade account read burst on the BIGGEST ACCOUNT under load ──

async function measureRoad3({ primary, since7d, buyPrice, sellPrice }) {
  const owner = primary.owner;
  const sinceAll = '1970-01-01T00:00:00.000Z';

  const endpointDefs = [
    ['positions', `/api/v1/venue/positions?owner=${owner}`],
    ['balances', `/api/v1/venue/balances?owner=${owner}`],
    ['accountSummary', `/api/v1/venue/account-summary?owner=${owner}`],
    ['ordersOpen', `/api/v1/venue/orders/open?owner=${owner}`],
    ['ordersHistory', `/api/v1/venue/orders/history?owner=${owner}&limit=100`],
    ['fills7d', `/api/v1/venue/fills?owner=${owner}&since=${encodeURIComponent(since7d)}&origins=true`],
    ['fillsAll', `/api/v1/venue/fills?owner=${owner}&since=${encodeURIComponent(sinceAll)}&origins=true`],
    ['funding7d', `/api/v1/venue/funding-payments?owner=${owner}&since=${encodeURIComponent(since7d)}`],
    ['accountHistoryAll', `/api/v1/venue/account-history?owner=${owner}&range=all`],
    ['protections', `/api/v1/venue/protections?owner=${owner}`],
    ['withdrawals', `/api/v1/venue/withdrawals?owner=${owner}`],
    ['session', `/api/v1/venue/session?owner=${owner}`],
  ];

  const together10Paths = [
    `/api/v1/venue/positions?owner=${owner}`,
    `/api/v1/venue/balances?owner=${owner}`,
    `/api/v1/venue/account-summary?owner=${owner}`,
    `/api/v1/venue/orders/open?owner=${owner}`,
    `/api/v1/venue/orders/history?owner=${owner}&limit=100`,
    `/api/v1/venue/fills?owner=${owner}&since=${encodeURIComponent(since7d)}&origins=true`,
    `/api/v1/venue/funding-payments?owner=${owner}&since=${encodeURIComponent(since7d)}`,
    `/api/v1/venue/account-history?owner=${owner}&range=all`,
    `/api/v1/venue/protections?owner=${owner}`,
    `/api/v1/venue/session?owner=${owner}`,
  ];
  const together10Url = buildTogetherUrl(together10Paths);

  const perEndpoint = Object.fromEntries(
    endpointDefs.map(([name]) => [name, { ms: [], errors: 0, timeouts: 0, slow5000ms: 0, bytesSum: 0, errorSamples: [] }]),
  );
  const orderMs = [];
  const burstWallClockMs = [];
  const togetherMs = [];
  let orderErrors = 0;
  let togetherErrors = 0;
  let togetherTimeouts = 0;
  let togetherBytesSum = 0;
  let togetherNullPartsTotal = 0;
  let togetherNon200PartsTotal = 0;
  let togetherPartsTotal = 0;
  let cyclesSucceeded = 0;
  const dataProof = {};

  for (let c = 0; c < ROAD3_CYCLES; c += 1) {
    const side = c % 2 === 0 ? 'buy' : 'sell';
    const order = await placeSessionOrder({
      trader: primary,
      symbol: 'BTC-PERP',
      side,
      price: side === 'buy' ? buyPrice : sellPrice,
      amount: '0.001',
      clientOrderKey: `bench:r3:${owner}:${c}`,
      timeoutMs: 30_000,
    });
    if (order.ok) orderMs.push(order.totalMs);
    else orderErrors += 1;

    // Immediately fire all 12 post-trade account reads in parallel
    const burstStart = performance.now();
    const replies = await Promise.all(
      endpointDefs.map(async ([name, rel]) => {
        const res = await timedFetch(`${EDGE}${rel}`, { token: primary.token, timeoutMs: 30_000 });
        return { name, res };
      }),
    );
    const burstElapsed = performance.now() - burstStart;
    const protections = replies.find(({ name }) => name === 'protections').res;
    const finalByKey = new Map(protections.body.protections.map((p) => [p.id, p.status]));
    const expected = [];
    for (let i = 0; i < PRIMARY_SEED.placeOrdersActions; i++) {
      const key = 'order:' + owner + ':bench-pos-' + i + ':';
      expected.push([key + 'stop_loss', i % 2 ? 'filled' : 'cancelled'], [key + 'take_profit', i % 2 ? 'cancelled' : 'filled']);
    }
    expect(expected.filter(([id, status]) => finalByKey.get(id) !== status).length).toBe(0);
    console.log('EXIT_CHECK', c, Math.round(protections.ms), Math.round(burstElapsed), expected.length, finalByKey.size);
    burstWallClockMs.push(burstElapsed);

    let allOk = order.ok;
    for (const { name, res } of replies) {
      const bucket = perEndpoint[name];
      if (res.ms >= 5_000) bucket.slow5000ms += 1;
      if (res.ok) {
        bucket.ms.push(res.ms);
        bucket.bytesSum += res.bytes;
        if (c === 0) {
          if (name === 'positions') dataProof.positionsCount = res.body?.value?.length ?? null;
          else if (name === 'ordersOpen') dataProof.openOrdersCount = res.body?.value?.length ?? null;
          else if (name === 'ordersHistory') dataProof.orderHistoryCount = res.body?.orders?.length ?? null;
          else if (name === 'fills7d') dataProof.fills7dCount = res.body?.value?.length ?? null;
          else if (name === 'fillsAll') dataProof.fillsAllCount = res.body?.value?.length ?? null;
          else if (name === 'funding7d') dataProof.funding7dCount = res.body?.value?.length ?? null;
          else if (name === 'accountHistoryAll') dataProof.accountHistoryPoints = res.body?.value?.accountValue?.value?.length ?? null;
          else if (name === 'protections') dataProof.protectionsCount = res.body?.protections?.length ?? null;
          else if (name === 'withdrawals') dataProof.withdrawalsCount = res.body?.value?.length ?? null;
          else if (name === 'session') dataProof.sessionState = res.body?.current?.state ?? null;
        }
      } else {
        allOk = false;
        bucket.errors += 1;
        if (res.timedOut) bucket.timeouts += 1;
        if (bucket.errorSamples.length < 3) bucket.errorSamples.push(res.error);
      }
    }

    // Batched /api/v1/together of 10 reads
    const tog = await timedFetch(together10Url, { token: primary.token, timeoutMs: 30_000 });
    if (tog.ok && Array.isArray(tog.body?.answers)) {
      togetherMs.push(tog.ms);
      togetherBytesSum += tog.bytes;
      for (const part of tog.body.answers) {
        togetherPartsTotal += 1;
        if (part === null) togetherNullPartsTotal += 1;
        else if (part.status !== 200) togetherNon200PartsTotal += 1;
      }
    } else {
      allOk = false;
      togetherErrors += 1;
      if (tog.timedOut) togetherTimeouts += 1;
    }

    if (allOk) cyclesSucceeded += 1;
  }

  const endpoints = {};
  for (const [name, b] of Object.entries(perEndpoint)) {
    endpoints[name] = summarizeSamples(b.ms, {
      errors: b.errors,
      timeouts: b.timeouts,
      slow5000ms: b.slow5000ms,
      extra: {
        avgBytes: b.ms.length ? Math.round(b.bytesSum / b.ms.length) : 0,
        ...(b.errorSamples.length ? { errorSamples: b.errorSamples } : {}),
      },
    });
  }

  return {
    cyclesAttempted: ROAD3_CYCLES,
    cyclesSucceeded,
    orderErrors,
    orderMs: summarizeSamples(orderMs, { errors: orderErrors }),
    burstWallClockMs: summarizeSamples(burstWallClockMs),
    together10Ms: summarizeSamples(togetherMs, {
      errors: togetherErrors,
      timeouts: togetherTimeouts,
      extra: {
        avgBytes: togetherMs.length ? Math.round(togetherBytesSum / togetherMs.length) : 0,
        partsTotal: togetherPartsTotal,
        nullPartsTotal: togetherNullPartsTotal,
        non200PartsTotal: togetherNon200PartsTotal,
      },
    }),
    endpoints,
    dataProof,
  };
}

// ── Human-readable scoreboard printer ──

function fmtRow(label, s, suffix = '') {
  const f = (v) => (v === null || v === undefined ? '-' : `${v}ms`);
  return `  ${label.padEnd(28)} n=${String(s.count ?? 0).padStart(4)}  p50=${f(s.p50).padStart(9)}  p95=${f(s.p95).padStart(9)}  max=${f(s.max).padStart(9)}  err=${String(s.errors ?? 0).padStart(3)}  to=${String(s.timeouts ?? 0).padStart(2)}${suffix ? `  ${suffix}` : ''}`;
}

function formatScoreboard(r) {
  const lines = [
    '',
    '================================================================================',
    '=== 10X WINS BENCHMARK SCOREBOARD ===',
    '================================================================================',
    `Venue: ${r.meta.venueId}  |  Workers: ${r.meta.workerCount}  |  Setup: ${r.meta.setupMs}ms  |  Node: ${r.meta.nodeVersion}`,
    `Big Account SQLite: ${r.seed.sqlite.primary.positions} pos, ${r.seed.sqlite.primary.liveOrders} open orders, ${r.seed.sqlite.primary.historicalOrders} hist orders, ${r.seed.sqlite.primary.fills}+${r.seed.sqlite.primary.pastFills} fills, ${r.seed.sqlite.primary.fundings}+${r.seed.sqlite.primary.pastFundings} fundings, ${r.seed.sqlite.primary.points} points, ${r.seed.sqlite.primary.withdrawals} withdrawals`,
    `Big Account Postgres: ${r.seed.postgres.primary.placeOrder} place_order, ${r.seed.postgres.primary.placeOrders} place_orders, ${r.seed.postgres.primary.withdraw} withdraw (+ ${r.seed.postgres.loadAccounts.total} rows across ${r.meta.workerCount} load accounts)`,
    '',
    '-- ROAD 1: Order Press -> Exchange (Big Account under 25-worker load) --',
    fmtRow('prepareMs', r.road1.prepareMs),
    fmtRow('signMs (local EIP-712)', r.road1.signMs),
    fmtRow('submitMs', r.road1.submitMs),
    fmtRow('totalMs', r.road1.totalMs, `ok=${r.road1.ordersSucceeded}/${r.road1.ordersAttempted}`),
    '',
    '-- ROAD 2: Price Exchange -> Screen (under 25-worker load) --',
    fmtRow('coldBookSubMs (WS)', r.road2.coldBookSubMs, `markets=${r.road2.coldBookSubMs.marketsTested}`),
    fmtRow(
      'warmBookTickLatencyMs (WS)',
      r.road2.warmBookTickLatencyMs,
      `delivered=${r.road2.warmBookTickLatencyMs.receivedDeliveries}/${r.road2.warmBookTickLatencyMs.expectedDeliveries}`,
    ),
    fmtRow('warmBookCadenceMs (WS)', r.road2.warmBookCadenceMs),
    `  marksChannel                 ackOk=${r.road2.marksChannel.ackOk}/${r.road2.marksChannel.subscribers}  live=${r.road2.marksChannel.liveFrames}  unavailable=${r.road2.marksChannel.unavailableFrames}  ackErr=${r.road2.marksChannel.ackErrors}`,
    fmtRow('GET /venue/markets', r.road2.httpPriceReads.markets, `avgBytes=${r.road2.httpPriceReads.markets.avgBytes}`),
    fmtRow('GET /venue/tickers', r.road2.httpPriceReads.tickers, `avgBytes=${r.road2.httpPriceReads.tickers.avgBytes}`),
    fmtRow(
      'GET facts.dayLines (1h)',
      r.road2.httpPriceReads.dayLines,
      `kept=${r.road2.httpPriceReads.dayLines.kept} lines=${r.road2.httpPriceReads.dayLines.lineCount}`,
    ),
    '',
    '-- ROAD 3: Post-Trade Account Refresh (Big Account under 25-worker load) --',
    fmtRow('cycle orderMs', r.road3.orderMs),
    fmtRow('12-read parallel wallClock', r.road3.burstWallClockMs, `cyclesOk=${r.road3.cyclesSucceeded}/${r.road3.cyclesAttempted}`),
    fmtRow(
      'GET /api/v1/together (10)',
      r.road3.together10Ms,
      `nullParts=${r.road3.together10Ms.nullPartsTotal}/${r.road3.together10Ms.partsTotal} non200=${r.road3.together10Ms.non200PartsTotal}`,
    ),
    ...Object.entries(r.road3.endpoints).map(([name, s]) => fmtRow(`  ${name}`, s, `avgBytes=${s.avgBytes} >=5s=${s.slow5000ms}`)),
    `  dataProof: ${JSON.stringify(r.road3.dataProof)}`,
    '',
    '-- BACKGROUND LOAD (25 concurrent HTTP + WS workers) --',
    `  requests: total=${r.backgroundLoad.total} ok=${r.backgroundLoad.ok} failed=${r.backgroundLoad.failed} (${r.backgroundLoad.errorRate}%) 429=${r.backgroundLoad.rateLimited429} timeouts=${r.backgroundLoad.timeouts} >=5000ms=${r.backgroundLoad.slow5000ms} duration=${r.backgroundLoad.durationMs}ms`,
    `  websockets: connected=${r.backgroundLoad.ws.connected}/${r.backgroundLoad.workers} book=${r.backgroundLoad.ws.totalBookFrames} trades=${r.backgroundLoad.ws.totalTradeFrames} candles=${r.backgroundLoad.ws.totalCandleFrames} marksLive=${r.backgroundLoad.ws.totalMarksLiveFrames} marksUnavail=${r.backgroundLoad.ws.totalMarksUnavailableFrames} wsErr=${r.backgroundLoad.ws.wsErrors}`,
    ...Object.entries(r.backgroundLoad.byEndpoint).map(([name, s]) =>
      fmtRow(`  bg:${name}`, s, `429=${s.rateLimited429} >=5s=${s.slow5000ms}`),
    ),
    '',
    '=== 10X WINS BENCHMARK JSON ===',
    JSON.stringify(r, null, 2),
    '=== END 10X WINS BENCHMARK SCOREBOARD ===',
    '',
  ];
  return lines.join('\n');
}

// ── Main benchmark test ──

test('10x wins services benchmark — all three hot roads on big 90-day account under 25-worker load', async ({ page }) => {
  const testInfo = test.info();
  test.setTimeout(600_000);
  const setupStart = performance.now();

  const [{ PracticeStore }, { parseAmount }] = await Promise.all([
    import(pathToFileURL(path.join(ROOT, 'packages/venue-practice/dist/index.js')).href),
    import(pathToFileURL(path.join(ROOT, 'packages/ledger-client/dist/money.js')).href),
  ]);

  // 1. Create primary big-account trader + 25 concurrent load traders purely via HTTP
  const primary = await createTraderHttp('benchbig', 0);
  const statusRes = await timedFetch(`${EDGE}/api/v1/venue/status`, { token: primary.token, timeoutMs: 30_000 });
  expect(statusRes.status, `venue/status: ${statusRes.error}`).toBe(200);
  const venueId = statusRes.body.venue.id;
  const builderAddress = statusRes.body.builder?.address ?? statusRes.body.builderAddress ?? null;

  await waitUntilMarketsTrading(primary.token);

  const loadTraders = await runInBatches(
    Array.from({ length: LOAD_WORKERS }, (_, i) => i + 1),
    4,
    (idx) => createTraderHttp('benchload', idx),
  );

  // Approve builder fees & start trading session keys on primary + all 25 load accounts
  await setupTradingPermissions(primary, builderAddress);
  await runInBatches(loadTraders, 4, (trader) => setupTradingPermissions(trader, builderAddress));

  // 2. Stop test-venue, seed BIG 90-DAY ACCOUNT (+ load accounts) in practice-accounts.sqlite, verify PracticeStore.load()
  const stateDir = localStackState();
  const sqliteFile = practiceAccountsFile(stateDir);
  await stopService('test-venue');
  const { pgActions, summary: sqliteSummary } = seedPracticeSqlite({
    sqliteFile,
    venueId,
    primary,
    loadTraders,
    builderAddress,
    parseAmount,
    PracticeStore,
  });

  // Restart trade (which starts test-venue on the seeded SQLite) and ws (so svc-ws lists all practice-test markets)
  const { HttpUserVenue } = await import(pathToFileURL(path.join(ROOT, 'services/svc-trade/dist/venue/http-user-venue.js')).href);
  const verify = new PracticeStore(sqliteFile);
  try {
    const { no } = verify.load().find((s) => s.owner.toLowerCase() === primary.owner.toLowerCase());
    const rows = encodeVenueWire([...verify.pastFills(no, 0), ...verify.fills(no, 0)]);
    expect(rows.length).toBe(10300);
    const account = { venueId, owner: primary.owner, subAccount: null };
    let body;
    const make = (practice) =>
      HttpUserVenue.connect({
        baseUrl: 'http://test.invalid',
        timeoutMs: 5000,
        fetch: async (url) =>
          new URL(url).pathname === '/venue'
            ? Response.json({
                venue: { id: venueId, displayName: 'TEST', proofLevel: 'simulator', ...(practice ? { practice: true } : {}) },
                chainId: 1,
                deposit: null,
              })
            : new Response(body),
      });
    const baseline = await make(false);
    const candidate = await make(true);
    const before = [],
      after = [],
      cold = [];
    for (let j = 0; j <= 20; j++) {
      const stamp = new Date(Date.now() + j).toISOString();
      body = JSON.stringify({ venueId, account: String(no), value: rows.slice(0, rows.length - 20 + j), asOf: stamp, reportedAt: null });
      const measure = async (reader, times) => {
        const start = performance.now();
        const result = await reader.fills(account, new Date(0), true);
        const duration = performance.now() - start;
        (j === 0 ? cold : times).push(round2(duration));
        return result;
      };
      const [a, b] =
        j % 2
          ? [await measure(candidate, after), await measure(baseline, before)]
          : [await measure(baseline, before), await measure(candidate, after)];
      expect(a.value.length).toBe(rows.length - 20 + j);
      expect(a.asOf.toISOString()).toBe(stamp);
      expect(JSON.stringify(encodeVenueWire(a)) === JSON.stringify(encodeVenueWire(b))).toBe(true);
    }
    console.log('APPEND_PATH', JSON.stringify({ cold, before: summarizeSamples(before), after: summarizeSamples(after), identical: 21 }));
  } finally {
    verify.close();
  }
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'practice-test' });
  await restartService('ws');

  const allMarkets = await waitUntilMarketsTrading(primary.token);
  await waitUntilWsReady();

  // 3. Seed Postgres trade.user_venue_actions (600 place_order + 300 place_orders + 20 withdraw on primary + load accounts)
  const pgSummary = seedTradePostgres({ pgActions, stateDir });

  // Read live BTC-PERP best prices so Road 1 & Road 3 IOC limit orders cross cleanly
  const bestRes = await timedFetch(`${EDGE}/api/v1/venue/best-prices?symbol=BTC-PERP`, { token: primary.token, timeoutMs: 15_000 });
  expect(bestRes.status, `best-prices BTC-PERP: ${bestRes.error}`).toBe(200);
  const bestAsk = Number(bestRes.body.value.ask ?? 60_001);
  const bestBid = Number(bestRes.body.value.bid ?? 59_999);
  const buyPrice = String(Math.round(bestAsk * 1.003));
  const sellPrice = String(Math.round(bestBid * 0.997));

  const setupMs = round2(performance.now() - setupStart);
  const since7d = new Date(Date.now() - 7 * DAY_MS).toISOString();
  const wsUrl = `ws://127.0.0.1:${STACK_PORTS.ws}/stream`;

  // 4. Start 25 concurrent background load workers (HTTP loops + open svc-ws streams)
  const bgLoad = await startBackgroundLoad({ loadTraders, wsUrl, since7d });

  let road1;
  let road2;
  let road3;
  let backgroundLoad;
  try {
    // Let background load reach steady concurrency briefly before measuring Road 1
    // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- warm-up window for 12 background load workers before Road 1
    await pause(500);

    // 5A. ROAD 1 — 25 orders on the BIG ACCOUNT through svc-edge (prepare -> EIP-712 session sign -> submit)
    await connectWalletWithToken(primary.token, primary.privateKey);
    const r1Prep = [];
    const r1Sign = [];
    const r1Sub = [];
    const r1Tot = [];
    let r1PrepErr = 0;
    let r1PrepTo = 0;
    let r1SubErr = 0;
    let r1SubTo = 0;
    let r1Ok = 0;
    let r1Fail = 0;
    const r1ErrorSamples = [];

    for (let i = 0; i < ROAD1_ORDERS; i += 1) {
      const side = i % 2 === 0 ? 'buy' : 'sell';
      const out = await placeSessionOrder({
        trader: primary,
        symbol: 'BTC-PERP',
        side,
        price: side === 'buy' ? buyPrice : sellPrice,
        amount: '0.001',
        clientOrderKey: `bench:r1:${primary.owner}:${i}`,
        timeoutMs: 25_000,
      });
      if (out.ok) {
        r1Ok += 1;
        r1Prep.push(out.prepareMs);
        r1Sign.push(out.signMs);
        r1Sub.push(out.submitMs);
        r1Tot.push(out.totalMs);
      } else {
        r1Fail += 1;
        if (out.stage === 'prepare') {
          r1PrepErr += 1;
          if (out.timedOut) r1PrepTo += 1;
        } else {
          r1SubErr += 1;
          if (out.timedOut) r1SubTo += 1;
        }
        if (r1ErrorSamples.length < 5) r1ErrorSamples.push(`#${i} (${out.stage}): ${out.error}`);
      }
    }

    road1 = {
      ordersAttempted: ROAD1_ORDERS,
      ordersSucceeded: r1Ok,
      ordersFailed: r1Fail,
      errorSamples: r1ErrorSamples,
      prepareMs: summarizeSamples(r1Prep, { errors: r1PrepErr, timeouts: r1PrepTo }),
      signMs: summarizeSamples(r1Sign),
      submitMs: summarizeSamples(r1Sub, { errors: r1SubErr, timeouts: r1SubTo }),
      totalMs: summarizeSamples(r1Tot, { errors: r1Fail, timeouts: r1PrepTo + r1SubTo }),
    };

    // 5B. ROAD 2 — Price exchange -> screen (WS cold subs, WS warm ticks & cadence, marks check, HTTP price reads)
    road2 = await measureRoad2({ primary, bgLoad, wsUrl, allMarkets });

    // 5C. ROAD 3 — 10 post-trade account refresh cycles on the BIG ACCOUNT under load
    await connectWalletWithToken(primary.token, primary.privateKey);
    road3 = await measureRoad3({ primary, since7d, buyPrice, sellPrice });
    for (let i = 0; i < 24; i++) {
      if (i % 8 === 0) await connectWalletWithToken(primary.token, primary.privateKey);
      const full = i % 4 === 1 || i % 4 === 2;
      const origins = i % 8 < 4 === (i % 2 === 0);
      const side = i % 2 === 0 ? 'buy' : 'sell';
      const placed = await placeSessionOrder({
        trader: primary,
        symbol: 'BTC-PERP',
        side,
        price: side === 'buy' ? buyPrice : sellPrice,
        amount: '0.001',
        clientOrderKey: 'bench:part:' + primary.owner + ':' + i,
      });
      expect(placed.ok).toBe(true);
      const rel =
        '/api/v1/venue/fills?owner=' +
        primary.owner +
        '&since=' +
        encodeURIComponent(full ? new Date(0).toISOString() : since7d) +
        (origins ? '&origins=true' : '');
      const take = await timedFetch(buildTogetherUrl([rel]), { token: primary.token, timeoutMs: 20000 });
      expect(take.body?.answers?.[0]?.status).toBe(200);
      const rows = take.body.answers[0].body.value;
      expect(rows.length).toBeGreaterThan(full ? 10000 : 700);
      console.log(
        'FILL_PATH',
        JSON.stringify({
          full,
          origins,
          total: Math.round(take.ms),
          n: rows.length,
          label: rows.filter((x) => x.origin).length,
          ...take.body.times[0],
        }),
      );
    }
  } finally {
    backgroundLoad = await bgLoad.stop();
  }

  const results = {
    meta: {
      timestamp: new Date().toISOString(),
      venueId,
      gitSha: process.env.GITHUB_SHA ?? null,
      nodeVersion: process.version,
      workerCount: LOAD_WORKERS,
      setupMs,
    },
    seed: {
      sqlite: sqliteSummary,
      postgres: pgSummary,
    },
    road1,
    road2,
    road3,
    backgroundLoad,
  };

  console.log(formatScoreboard(results));
  await testInfo.attach('10x-scoreboard.json', {
    body: Buffer.from(JSON.stringify(results, null, 2)),
    contentType: 'application/json',
  });

  // Sanity assertions only — never assert arbitrary speed ceilings so baseline runs cleanly!
  expect(results.road1.totalMs.count, `Road 1 orders failed: ${JSON.stringify(results.road1.errorSamples)}`).toBeGreaterThan(0);
  expect(results.road2.coldBookSubMs.count, `Road 2 cold book subs failed: ${JSON.stringify(results.road2.coldBookSubMs)}`).toBeGreaterThan(
    0,
  );
  expect(results.road3.burstWallClockMs.count).toBeGreaterThan(0);
  expect(results.backgroundLoad.total).toBeGreaterThan(0);
  expect(road1.ordersSucceeded).toBe(ROAD1_ORDERS);
  expect(road3.orderErrors).toBe(0);

  // Additional browser phase on the same synthetic account. Keep it out of the API timing window.
  console.log('DESK_STAGE opening');
  page.on('response', async (res) => {
    if (!res.url().includes('/api/v1/together?')) return;
    const paths = new URL(res.url()).searchParams
      .getAll('ask')
      .map((x) => new URL(x, 'http://localhost').pathname.split('/').at(-1))
      .map((x) => (/^[a-zA-Z.-]+$/.test(x) ? x : 'other'));
    const row = await res.json().catch(() => null);
    if (row?.times?.length && (paths.includes('positions') || paths.includes('fills'))) {
      console.log('BATCH_PATH', JSON.stringify([row.times[0].start, paths.map((x, i) => [x, row.times[i].end, row.times[i].venue])]));
    }
  });
  let wantedQuote = null;
  let bookWireAt = null;
  page.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      if (wantedQuote && !bookWireAt && typeof payload === 'string' && payload.includes('BTC-PERP') && payload.includes(wantedQuote))
        bookWireAt = Date.now();
    }),
  );
  await page.addInitScript(() => {
    window.deskTasks = [];
    const obs = new PerformanceObserver((events) => {
      for (const l of events.getEntries())
        window.deskTasks.push([Math.round(l.startTime + performance.timeOrigin), Math.round(l.duration)]);
    });
    obs.observe({ type: 'longtask' });
  });
  page.setDefaultTimeout(20000);
  await page.setViewportSize({ width: 1710, height: 980 });
  await openToTrade(page, primary.who, primary.privateKey);
  await windowsAway(page);
  await page.mouse.move(1, 1);
  await page.locator('.summit .bids button[data-price]').first().waitFor({ state: 'visible', timeout: 30000 });
  const crowd = await startBackgroundLoad({ loadTraders, wsUrl, since7d });
  try {
    console.log('DESK_STAGE prices');
    const samples = [];
    for (const price of [60050, 60100, 60150, 60200, 60150, 60100, 60050, 60000, 59950, 60000]) {
      const bid = String(price - 1);
      wantedQuote = '"' + bid + '"';
      bookWireAt = null;
      await page.evaluate((want) => {
        window.paintAt = null;
        window.matchedAt = null;
        const changes = new MutationObserver(() => {
          if (document.querySelector('.summit .bids button[data-price="' + want + '"]')) {
            window.matchedAt = Date.now();
            changes.disconnect();
          }
        });
        changes.observe(document.querySelector('.summit .bids'), {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-price'],
        });
        const watch = () => {
          const row = document.querySelector('.summit .bids button[data-price="' + want + '"]');
          if (
            row?.getBoundingClientRect().height &&
            row.querySelector('.pos')?.innerText.replaceAll(',', '').replace(/\.0+$/, '') === want
          ) {
            requestAnimationFrame(() => {
              window.paintAt = Date.now();
            });
          } else requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      }, bid);
      const start = Date.now();
      const moved = await timedFetch(TEST_VENUE + '/test/set-mark', {
        method: 'POST',
        body: { symbol: 'BTC-PERP', price: String(price) },
        timeoutMs: 5000,
      });
      expect(moved.ok).toBe(true);
      await page.waitForFunction(() => window.paintAt !== null, null, { timeout: 10000 });
      samples.push((await page.evaluate(() => window.paintAt)) - start);
      const matched = await page.evaluate(() => window.matchedAt);
      console.log('PRICE_PATH', bookWireAt ? bookWireAt - start : null, matched ? matched - start : null, samples.at(-1), start, bid);
      await pause(150);
    }
    console.log('DESK_PRICES', JSON.stringify({ samples, ...summarizeSamples(samples) }));
    for (let i = 0; i < 6; i += 1) {
      const pos = async () => (await venueRecord(primary.owner, '/positions')).value.find((row) => row.symbol === 'BTC-PERP');
      const current = await pos();
      expect(current.side).toBe('long');
      await expect
        .poll(
          async () => {
            const rows = await positionsShown(page);
            const size = Array.isArray(rows) && rows.find((row) => row.market === 'BTC-PERP')?.size;
            return size && toUnits(size) === toUnits(current.size);
          },
          { timeout: 30000 },
        )
        .toBe(true);
      console.log('DESK_STAGE ticket', i);
      // An earlier buy can leave the existing stop covering only part of this position.
      // In that case the desk asks us to choose Stop before it shows the price field.
      const ticket = page.getByRole('form', { name: 'Order for BTC-PERP', exact: true });
      const protect = ticket.getByRole('checkbox', { name: 'Stop', exact: true });
      const covered = await protect.isChecked();
      console.log('DESK_STAGE initial stop checkbox', covered);
      if (!covered) await protect.check();
      const size = '0.01';
      const expected = fromUnits(toUnits(current.size) + toUnits(size));
      await fillTicket(page, { market: 'BTC-PERP', side: 'long', size, stop: String(58000 - i * 100) });
      console.log('DESK_STAGE review', i);
      const action = theTrade(page);
      const reviewed = await review(action);
      expect(reviewed.sends, reviewed.words).toBe(true);
      await expect(page.locator('dialog.review .confirmFoot').getByRole('button', { name: /^Confirm / })).toBeEnabled({ timeout: 30000 });
      await page.evaluate((wanted) => {
        window.confirmedAt = null;
        window.positionAt = null;
        window.positionSeen = null;
        performance.clearResourceTimings();
        const pressed = (evt) => {
          if (!evt.target.closest('dialog.review .confirmFoot button')) return;
          window.confirmedAt = Date.now();
          const check = new MutationObserver(() => {
            const row = [...document.querySelectorAll('table.openPositions tbody tr')].find(
              (r) => r.querySelector('.marketLink b')?.textContent.trim() === 'BTC' && r.getBoundingClientRect().height,
            );
            const quantity = row?.cells[1]?.innerText.replaceAll(',', '').match(/\d+(?:\.\d+)?/)?.[0];
            if (quantity?.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') === wanted) {
              window.positionSeen = Date.now();
              check.disconnect();
            }
          });
          check.observe(document.querySelector('table.openPositions'), { subtree: true, characterData: true, childList: true });
          document.removeEventListener('pointerdown', pressed, true);
          const changed = () => {
            const row = [...document.querySelectorAll('table.openPositions tbody tr')].find(
              (r) => r.querySelector('.marketLink b')?.innerText.trim() === 'BTC' && r.getBoundingClientRect().height,
            );
            const quantity = row?.cells[1]?.innerText.replaceAll(',', '').match(/\d+(?:\.\d+)?/)?.[0];
            if (quantity?.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') === wanted)
              requestAnimationFrame(() => {
                window.positionAt = Date.now();
              });
            else requestAnimationFrame(changed);
          };
          requestAnimationFrame(changed);
        };
        document.addEventListener('pointerdown', pressed, true);
      }, expected);
      await send(action);
      const result = await answer(action);
      expect(result.result, result.words).toBe('accepted');
      const press = await page.evaluate(() => window.confirmedAt);
      expect(press).toBeGreaterThan(0);
      const fills = (await venueRecord(primary.owner, '/fills', { since: new Date(press).toISOString() })).value.filter(
        (f) => f.symbol === 'BTC-PERP',
      );
      expect(new Set(fills.map((f) => f.venueClientOrderId)).size).toBe(1);
      expect(fills.reduce((sum, f) => sum + toUnits(f.amount), 0n)).toBe(toUnits(size));
      const filled = Math.max(...fills.map((f) => new Date(f.filledAt).getTime()));
      expect(filled).toBeGreaterThanOrEqual(press);
      expect(toUnits((await pos()).size)).toBe(toUnits(expected));
      const calls = await page.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .filter((entry) => /\/venue\/(prepare|submit)$/.test(new URL(entry.name).pathname))
          .map((entry) => [
            new URL(entry.name).pathname.split('/').at(-1),
            Math.round(performance.timeOrigin + entry.startTime - window.confirmedAt),
            Math.round(entry.duration),
          ]),
      );
      console.log('DESK_TRADE', i, filled - press, 'ms to fill', JSON.stringify(calls));
      await windowsAway(page);
      await page.waitForFunction(() => window.positionAt !== null, null, { timeout: 20000 });
      console.log('DESK_ACCOUNT', i, (await page.evaluate(() => window.positionAt)) - filled, 'ms after fill');
      const trace = await page.evaluate(() => {
        const clean = (value) => {
          const url = new URL(value, location.origin);
          const name = url.pathname.replace(/^\/api\/(v1\/venue|trade\/trpc)\//, '');
          if (!/^[a-zA-Z./-]{1,45}$/.test(name)) return 'other';
          return name + (name === 'fills' ? (url.searchParams.get('since')?.startsWith('1970') ? '-all' : '-recent') : '');
        };
        const ms = (x) => Math.round(performance.timeOrigin + x - window.confirmedAt);
        const reqs = performance
          .getEntriesByType('resource')
          .filter((e) => e.name.includes('/api/') && ms(e.startTime) > -100)
          .map((e) => {
            const url = new URL(e.name);
            return [
              url.pathname.endsWith('/together') ? url.searchParams.getAll('ask').map(clean).join('+') : clean(e.name),
              ms(e.startTime),
              ms(e.responseStart),
              ms(e.responseEnd),
              e.decodedBodySize,
            ];
          });
        return {
          dom: window.positionSeen ? window.positionSeen - window.confirmedAt : null,
          screen: window.positionAt - window.confirmedAt,
          reqs,
          tasks: window.deskTasks.filter((t) => t[0] >= window.confirmedAt - 20).map((t) => [t[0] - window.confirmedAt, t[1]]),
        };
      });
      console.log('BROWSER_PATH', i, JSON.stringify(trace));
    }
  } finally {
    const pressure = await crowd.stop();
    console.log('DESK_LOAD', pressure.total, pressure.failed);
    const dir = path.join(stateDir, 'logs');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.log'))) {
      const marks = fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/BENCH_BOOK (venue|trade|ws) (\d+) (\d+)/g);
      for (const [, step, time, raw] of marks) {
        const price = step === 'ws' ? raw : fromUnits(BigInt(raw));
        if (/^[56]\d{4}$/.test(price)) console.log('MARK_PATH', step, time, price);
      }
    }
  }
});
