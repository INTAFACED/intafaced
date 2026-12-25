// World: book, restart
/**
 * ALREADY OPEN (project-state#5684) — 20-pair interleaved Chrome ruler.
 *
 * Measures, on our biggest seeded 90-day account (6 open positions, 8 live resting/stop orders,
 * 10,000 fills, 1,800 historical orders, 1,600 fundings, 4,000 points, 20 withdrawals) in real Chromium:
 *   1. First-visit Home -> Desk + immediate 's' key (empty cache & localStorage): press -> live book + key kept.
 *   2. Repeat Home -> Desk (click without early key -> live book & overlay clear -> 's' key).
 *   3. Every Desktop room (Desk -> Home, Markets, Money, Activity, Account, Home) & Phone rooms (393x852).
 *   4. After 1 hour asleep (on Home -> click Desk + 's', and on Desk -> wake to fresh live book),
 *      including honesty checks that old figures never claim "Live prices" without saying so.
 *   5. Pay-nowhere-else guardrails: cold Home speed/bytes/LOAF, and 4s steady idle Home CPU/script/layout/
 *      heap/DOM nodes/HTTP/WS traffic (including desk-only WS frames while nobody looks at Desk).
 *
 * Runs 20 counterbalanced interleaved pairs (OLD/NEW on odd pairs, NEW/OLD on even pairs) by
 * hot-swapping local-test-site.mjs's customer-dist.json between ~/bench-dists/old and ~/bench-dists/new,
 * recording os.loadavg() beside every single arm and pair.
 *
 * Never merge this bench file into main.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { encodeVenueWire, venueClientOrderId } from '@intafaced/venue-contracts';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { localStackState, localTestDeviceState } from '../../../../tooling/scripts/local-test-facts.mjs';
import { localPgBin } from '../../../../tooling/scripts/local-test-state.mjs';
import { practiceAccountsFile } from '../../../../tooling/scripts/local-test-venue.mjs';
import { expect, test } from './journey.mjs';
import { DEVICE_KEY, EDGE, ORIGIN, ROOT, STACK_PORTS, mailedCodes, nextMailedCode, restartService, stopService } from './stack.mjs';
import { installTestWallet, TEST_WALLET } from './test-wallet.mjs';
import { signPrepared, venueForThisFile } from './venue.mjs';

// 'SAME' proves the ruler on today's version (A/A control: OLD === NEW === HEAD).
// Set to a baseline commit SHA (e.g. '68c6df1a76') on comparison branches to build OLD from baseline.
const BASELINE_REF = 'd8c04832435c59943abd48c738687cd3b7860ab4';
const PAIRS = 20;
const IDLE_WINDOW_MS = 4_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;
const TEST_CHAIN_ID = 84532;
const DB_NAME = 'intafaced_local_test';

const PRIMARY_SEED = {
  placeOrderActions: 600,
  placeOrdersActions: 300,
  extraHistoryOrders: 300,
  fills: 10_000,
  pastFills: 300,
  fundings: 1_600,
  pastFundings: 300,
  points: 4_000,
  withdrawals: 20,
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

// ── Statistics & honesty evaluator (exported/self-tested before pairs) ──

function evaluateDeskOutcome({ liveBookVisible, earlyKeyExpected, earlyKeyKept, dishonestStale, overlayCovered }) {
  const losses = [];
  if (overlayCovered) losses.push('overlay_covered');
  if (!liveBookVisible) losses.push('book_not_live');
  if (earlyKeyExpected && !earlyKeyKept) losses.push('key_lost');
  if (dishonestStale) losses.push('stale_unmarked');
  return { ok: losses.length === 0, losses };
}

function runRulerSelfTest() {
  const pass = evaluateDeskOutcome({
    liveBookVisible: true,
    earlyKeyExpected: true,
    earlyKeyKept: true,
    dishonestStale: false,
    overlayCovered: false,
  });
  const keyLost = evaluateDeskOutcome({
    liveBookVisible: true,
    earlyKeyExpected: true,
    earlyKeyKept: false,
    dishonestStale: false,
    overlayCovered: false,
  });
  const staleLie = evaluateDeskOutcome({
    liveBookVisible: true,
    earlyKeyExpected: false,
    earlyKeyKept: true,
    dishonestStale: true,
    overlayCovered: false,
  });
  const covered = evaluateDeskOutcome({
    liveBookVisible: true,
    earlyKeyExpected: false,
    earlyKeyKept: true,
    dishonestStale: false,
    overlayCovered: true,
  });
  expect(pass.ok).toBe(true);
  expect(keyLost.ok).toBe(false);
  expect(keyLost.losses).toContain('key_lost');
  expect(staleLie.ok).toBe(false);
  expect(staleLie.losses).toContain('stale_unmarked');
  expect(covered.ok).toBe(false);
  expect(covered.losses).toContain('overlay_covered');
  console.log('RULER_SELF_TEST', JSON.stringify({ pass: true, checks: ['valid', 'key_lost', 'stale_unmarked', 'overlay_covered'] }));
}

const round1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

function quantile(values, q) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return round1(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}

function twoSidedSignP(wins, losses) {
  const n = wins + losses;
  if (n === 0) return 1;
  const k = Math.min(wins, losses);
  // Exact binomial sum: 2 * sum_{i=0..k} C(n, i) * 0.5^n
  let c = 1;
  let sum = 1;
  for (let i = 1; i <= k; i += 1) {
    c = (c * (n - i + 1)) / i;
    sum += c;
  }
  return Math.min(1, round2(2 * sum * 0.5 ** n));
}

function summarizeMetric(pairs, key) {
  const oldVals = [];
  const newVals = [];
  const deltas = [];
  let newWins = 0;
  let oldWins = 0;
  let ties = 0;
  for (const p of pairs) {
    const o = p.old?.[key];
    const n = p.new?.[key];
    if (Number.isFinite(o)) oldVals.push(o);
    if (Number.isFinite(n)) newVals.push(n);
    if (Number.isFinite(o) && Number.isFinite(n)) {
      const d = n - o;
      deltas.push(d);
      if (d < 0) newWins += 1;
      else if (d > 0) oldWins += 1;
      else ties += 1;
    }
  }
  const oldMed = quantile(oldVals, 0.5);
  const newMed = quantile(newVals, 0.5);
  const deltaMed = quantile(deltas, 0.5);
  return {
    n: deltas.length,
    old: { p50: oldMed, p75: quantile(oldVals, 0.75), p95: quantile(oldVals, 0.95), min: quantile(oldVals, 0), max: quantile(oldVals, 1) },
    new: { p50: newMed, p75: quantile(newVals, 0.75), p95: quantile(newVals, 0.95), min: quantile(newVals, 0), max: quantile(newVals, 1) },
    deltaP50: deltaMed,
    pctChange: oldMed && oldMed !== 0 && deltaMed !== null ? round1(((newMed - oldMed) / oldMed) * 100) : null,
    newWins,
    oldWins,
    ties,
    signP: twoSidedSignP(newWins, oldWins),
  };
}

function hostLoad() {
  const [l1, l5, l15] = os.loadavg();
  return {
    load1: round2(l1),
    load5: round2(l5),
    load15: round2(l15),
    cpus: os.cpus().length,
    freeMemMB: Math.round(os.freemem() / (1024 * 1024)),
  };
}

// ── PracticeStore codec & big-account seeder ──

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
const sqlQuote = (text) => `'${String(text).replace(/'/g, "''")}'`;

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
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return {
      ok: res.status === 200,
      status: res.status,
      ms: performance.now() - started,
      body: parsed,
      error: res.status === 200 ? null : `HTTP ${res.status}: ${text.slice(0, 200)}`,
    };
  } catch (err) {
    return { ok: false, status: 0, ms: performance.now() - started, body: null, error: String(err) };
  }
}

async function loginWithToken(who) {
  const res = await timedFetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    body: { deviceKey: DEVICE_KEY, identifier: who.email, password: who.password },
    timeoutMs: 30_000,
  });
  expect(res.status, `auth.login: ${res.error}`).toBe(200);
  const data = res.body?.result?.data;
  expect(typeof data?.accessToken).toBe('string');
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

async function createPrimaryBigTrader() {
  const suffix = `${Date.now().toString(36)}x${randomBytes(2).toString('hex')}`;
  const handle = `rulerbig${suffix}`;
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
    expect(res.status, `${proc}: ${res.error}`).toBe(200);
    return res.body.result.data;
  };

  const seen = mailedCodes(email).length;
  const { flowId } = await idPost('auth.loginCodeRequest', { identifier: email });
  const code = await nextMailedCode(email, seen, 30_000);
  const opened = await idPost('auth.loginWithCode', { flowId, code });
  expect(opened.next).toBe('about_you');
  const finished = await idPost('auth.signUpFinish', {
    flowId: opened.flowId,
    ticket: opened.ticket,
    email,
    legalName: 'TEST Ruler',
    handle,
    password,
    country: 'DE',
    usPerson: false,
    dateOfBirth: '1990-05-01',
    accountType: 'individual',
  });
  expect(finished.trading?.state).toBe('cleared');

  const { userId, token } = await loginWithToken(who);
  const privateKey = generatePrivateKey();
  const ownerKey = privateKeyToAccount(privateKey);
  const owner = ownerKey.address.toLowerCase();
  await connectWalletWithToken(token, privateKey);

  const bal = await timedFetch(`${EDGE}/api/v1/venue/balances?owner=${owner}`, { token, timeoutMs: 30_000 });
  expect(bal.status, `initial balances: ${bal.error}`).toBe(200);
  expect(bal.body.value.some((b) => b.asset === 'USDC' && Number(b.total) > 0)).toBe(true);

  return { who, userId, token, privateKey, ownerKey, owner, sessionKey: null, sessionAddress: null };
}

async function setupTradingPermissions(trader, builderAddress) {
  if (builderAddress) {
    const prepFee = await timedFetch(`${EDGE}/api/v1/venue/prepare`, {
      method: 'POST',
      token: trader.token,
      body: {
        owner: trader.owner,
        subAccount: null,
        signer: { role: 'owner', address: trader.owner },
        intent: { kind: 'approve_builder_fee', builder: builderAddress, maxFeeBps: '10' },
        actionKey: `ruler:builder:${trader.owner}`,
      },
      timeoutMs: 30_000,
    });
    expect(prepFee.status).toBe(200);
    const feeSig = await signPrepared(trader.ownerKey, prepFee.body.prepared);
    const sentFee = await timedFetch(`${EDGE}/api/v1/venue/submit`, {
      method: 'POST',
      token: trader.token,
      body: { actionKey: prepFee.body.actionKey, signature: feeSig },
      timeoutMs: 30_000,
    });
    expect(sentFee.status).toBe(200);
  }
  const sessionKey = privateKeyToAccount(generatePrivateKey());
  const sessionAddress = sessionKey.address.toLowerCase();
  const started = await timedFetch(`${EDGE}/api/v1/venue/session/start`, {
    method: 'POST',
    token: trader.token,
    body: { owner: trader.owner, agentAddress: sessionAddress },
    timeoutMs: 30_000,
  });
  expect(started.status).toBe(200);
  const sessSig = await signPrepared(trader.ownerKey, started.body.prepared);
  const sentSess = await timedFetch(`${EDGE}/api/v1/venue/submit`, {
    method: 'POST',
    token: trader.token,
    body: { actionKey: started.body.actionKey, signature: sessSig },
    timeoutMs: 30_000,
  });
  expect(sentSess.status).toBe(200);
  trader.sessionKey = sessionKey;
  trader.sessionAddress = sessionAddress;
}

async function waitUntilMarketsAndWsReady(token) {
  await expect
    .poll(
      async () => {
        const res = await timedFetch(`${EDGE}/api/v1/venue/markets`, { token, timeoutMs: 10_000 });
        if (!res.ok || !Array.isArray(res.body?.value)) return false;
        const btc = res.body.value.find((m) => m.symbol === 'BTC-PERP');
        const nvda = res.body.value.find((m) => m.symbol === 'xyz:NVDA-PERP');
        return Boolean(btc?.status === 'trading' && btc?.mark?.known && nvda?.status === 'trading' && nvda?.mark?.known);
      },
      { timeout: 30_000, intervals: [300], message: 'practice-test markets ready' },
    )
    .toBe(true);

  await expect
    .poll(
      async () => {
        const res = await timedFetch(`http://127.0.0.1:${STACK_PORTS.ws}/ready`, { timeoutMs: 5_000 });
        return Boolean(res.ok && res.body?.ready === true && res.body?.markets?.includes('BTC-PERP'));
      },
      { timeout: 30_000, intervals: [300], message: 'svc-ws ready' },
    )
    .toBe(true);
}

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

function seedBigAccountSqlite({ sqliteFile, venueId, primary, builderAddress, parseAmount, PracticeStore }) {
  const db = new DatabaseSync(sqliteFile);
  const pgActions = [];
  try {
    db.exec('PRAGMA synchronous = FULL');
    const epoch = db.prepare('SELECT v FROM venue WHERE k = ?').get('epoch')?.v ?? 'ruler001';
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

    const row = db.prepare('SELECT no, version, state FROM accounts WHERE owner = ?').get(primary.owner);
    if (!row) throw new Error(`account ${primary.owner} missing from sqlite`);
    const no = row.no;
    const state = thawCodec(row.state);

    db.exec('BEGIN IMMEDIATE');
    try {
      const existingEntries = db.prepare('SELECT seq, amount FROM entries WHERE account = ?').all(no);
      const existingSum = existingEntries.reduce((acc, r) => acc + BigInt(r.amount), 0n);
      const maxEntrySeq = existingEntries.reduce((acc, r) => Math.max(acc, r.seq), 0);

      const isolatedMargin = parseAmount('700');
      const targetCash = parseAmount('99300');
      const targetBooked = targetCash + isolatedMargin;
      const depositDelta = targetBooked - existingSum;
      const depositAt = nowMs - 89 * DAY_MS;

      if (depositDelta !== 0n) {
        const depositRef = `ruler:deposit:${no}:1`;
        insEntry.run(no, maxEntrySeq + 1, 'deposit', depositRef, depositDelta.toString(), depositAt);
        insArrival.run(
          no,
          depositRef,
          depositAt,
          freezeCodec({ arrivalId: depositRef, kind: 'deposit', asset: 'USDC', amount: depositDelta, arrivedAt: new Date(depositAt) }),
        );
      }

      const positions = new Map([
        ['BTC-PERP', { size: parseAmount('0.15'), cost: parseAmount('8925'), margin: 0n, fundedThrough: hourNow }],
        ['ETH-PERP', { size: -parseAmount('2.5'), cost: -parseAmount('7625'), margin: 0n, fundedThrough: hourNow }],
        ['SOL-PERP', { size: parseAmount('40'), cost: parseAmount('5880'), margin: 0n, fundedThrough: hourNow }],
        ['AVAX-PERP', { size: parseAmount('120'), cost: parseAmount('3540'), margin: 0n, fundedThrough: hourNow }],
        ['LINK-PERP', { size: -parseAmount('180'), cost: -parseAmount('3672'), margin: 0n, fundedThrough: hourNow }],
        ['xyz:NVDA-PERP', { size: parseAmount('25'), cost: parseAmount('3450'), margin: isolatedMargin, fundedThrough: hourNow }],
      ]);
      const settings = new Map([
        ['BTC-PERP', { x: 10, mode: 'cross' }],
        ['ETH-PERP', { x: 5, mode: 'cross' }],
        ['SOL-PERP', { x: 5, mode: 'cross' }],
        ['AVAX-PERP', { x: 5, mode: 'cross' }],
        ['LINK-PERP', { x: 4, mode: 'cross' }],
        ['xyz:NVDA-PERP', { x: 5, mode: 'isolated' }],
      ]);
      const todayKey = new Date(nowMs).toISOString().slice(0, 10);
      updAccount.run(
        row.version + 1,
        freezeCodec({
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
          volume: new Map([[todayKey, parseAmount('1850000')]]),
          liquidating: new Map(),
          cancelsAt: null,
          lastFired: null,
        }),
        no,
      );

      let orderSeq = 1;
      const recordedOrderCloids = [];
      const agentSigner = { role: 'agent', address: primary.sessionAddress };
      const ownerSigner = { role: 'owner', address: primary.owner };

      for (let i = 0; i < PRIMARY_SEED.placeOrderActions; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const atMs = nowMs - 88 * DAY_MS + Math.floor((i * 88 * DAY_MS) / PRIMARY_SEED.placeOrderActions);
        const atDate = new Date(atMs);
        const side = i % 2 === 0 ? 'buy' : 'sell';
        const key = `ruler:po:${primary.owner}:${i}`;
        const cloid = venueClientOrderId(venueId, key);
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
        };
        const prepared = buildPgPreparedAction({
          venueId,
          owner: primary.owner,
          signer: agentSigner,
          intent,
          nonce: String(atMs * 10 + 1),
          cloid,
          builderFee: builderFeeObj,
          preparedAt: atDate,
        });
        pgActions.push({
          userId: primary.userId,
          businessKey: key,
          venueId,
          kind: 'place_order',
          prepared,
          digest: prepared.digest,
          signature: { digest: prepared.digest, signature: `0x${'11'.repeat(65)}`, signedBy: agentSigner.address },
          lastOutcome: { definite: true, accepted: true, venueRef: orderObj.venueOrderId, order: orderObj, asOf: atDate },
          createdAt: atDate,
        });
      }

      for (let i = 0; i < PRIMARY_SEED.placeOrdersActions; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const atMs = nowMs - 85 * DAY_MS + Math.floor((i * 85 * DAY_MS) / PRIMARY_SEED.placeOrdersActions);
        const atDate = new Date(atMs);
        const actionKey = `order:${primary.owner}:ruler-pos-${i}`;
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
          freezeCodec({ seq: stopSeq, placedAt: atDate, builderFee: null, parent: { cloid: entryCloid, live: false }, order: stopOrder }),
        );
        insOrder.run(
          no,
          tpCloid,
          0,
          atMs,
          tpSeq,
          freezeCodec({ seq: tpSeq, placedAt: atDate, builderFee: null, parent: { cloid: entryCloid, live: false }, order: tpOrder }),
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
        const intent = {
          kind: 'place_orders',
          actionKey,
          orders: [
            {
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
            },
            {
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
            },
            {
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
            },
          ],
        };
        const prepared = buildPgPreparedAction({
          venueId,
          owner: primary.owner,
          signer: agentSigner,
          intent,
          nonce: String(atMs * 10 + 2),
          cloid: entryCloid,
          builderFee: builderFeeObj,
          preparedAt: atDate,
        });
        pgActions.push({
          userId: primary.userId,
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
        });
      }

      for (let i = 0; i < PRIMARY_SEED.extraHistoryOrders; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const atMs = nowMs - 80 * DAY_MS + Math.floor((i * 79 * DAY_MS) / PRIMARY_SEED.extraHistoryOrders);
        const atDate = new Date(atMs);
        const key = `ruler:hist:${primary.owner}:${i}`;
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

      const liveSpecs = [
        {
          key: `ruler:live:${primary.owner}:btc-bid`,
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
          key: `ruler:live:${primary.owner}:btc-ask`,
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
          key: `ruler:live:${primary.owner}:eth-bid`,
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
          key: `ruler:live:${primary.owner}:sol-bid`,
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
          key: `protection:${primary.owner}:stop_loss:ruler-btc-sl`,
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
          key: `protection:${primary.owner}:take_profit:ruler-btc-tp`,
          symbol: 'BTC-PERP',
          side: 'sell',
          type: 'market',
          tif: 'IOC',
          price: '65000',
          amount: '0.15',
          reduceOnly: true,
          origin: 'take_profit',
          trigger: { price: parseAmount('66000'), source: 'mark', role: 'take_profit', state: 'waiting', triggeredAt: null, failure: null },
        },
        {
          key: `protection:${primary.owner}:stop_loss:ruler-eth-sl`,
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
          key: `protection:${primary.owner}:stop_loss:ruler-sol-sl`,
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
          const prepared = buildPgPreparedAction({
            venueId,
            owner: primary.owner,
            signer: agentSigner,
            intent,
            nonce: String(placedAt.getTime() * 10 + 4 + liveIdx),
            cloid,
            builderFee: null,
            preparedAt: placedAt,
          });
          pgActions.push({
            userId: primary.userId,
            businessKey: spec.key,
            venueId,
            kind: 'place_order',
            prepared,
            digest: prepared.digest,
            signature: { digest: prepared.digest, signature: `0x${'44'.repeat(65)}`, signedBy: agentSigner.address },
            lastOutcome: { definite: true, accepted: true, venueRef: orderObj.venueOrderId, order: orderObj, asOf: placedAt },
            createdAt: placedAt,
          });
        }
      }

      for (let i = 0; i < PRIMARY_SEED.fills; i += 1) {
        const ref = recordedOrderCloids[i % recordedOrderCloids.length];
        const atMs = nowMs - 89 * DAY_MS + Math.floor((i * 89 * DAY_MS) / PRIMARY_SEED.fills);
        const fillSeq = i + 1;
        insFill.run(
          no,
          fillSeq,
          atMs,
          freezeCodec({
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
          }),
        );
      }
      for (let i = 0; i < PRIMARY_SEED.pastFills; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const atMs = nowMs - 120 * DAY_MS + Math.floor((i * 29 * DAY_MS) / PRIMARY_SEED.pastFills);
        insPastFill.run(
          no,
          i + 1,
          freezeCodec({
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
          }),
        );
      }
      for (let i = 0; i < PRIMARY_SEED.pastFundings; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const periodMs = hourNow - (91 * 24 + PRIMARY_SEED.pastFundings - i) * HOUR_MS;
        insPastFunding.run(
          no,
          i + 1,
          freezeCodec({
            paymentId: `past-funding:${mkt.symbol}:${periodMs}`,
            symbol: mkt.symbol,
            side: i % 2 === 0 ? 'long' : 'short',
            size: parseAmount(mkt.size),
            markPrice: parseAmount(mkt.price),
            rate: parseAmount('0.0000125'),
            amount: i % 2 === 0 ? -parseAmount('0.12') : parseAmount('0.11'),
            asset: 'USDC',
            periodAt: new Date(periodMs),
          }),
        );
      }
      for (let i = 0; i < PRIMARY_SEED.fundings; i += 1) {
        const mkt = SEED_MARKETS[i % SEED_MARKETS.length];
        const hoursBack = Math.max(1, PRIMARY_SEED.fundings - i);
        const periodMs = hourNow - hoursBack * HOUR_MS;
        const paymentId = `funding:${mkt.symbol}:${periodMs}:${i}`;
        insFunding.run(
          no,
          paymentId,
          periodMs,
          freezeCodec({
            paymentId,
            symbol: mkt.symbol,
            side: i % 2 === 0 ? 'long' : 'short',
            size: parseAmount(mkt.size),
            markPrice: parseAmount(mkt.price),
            rate: parseAmount('0.0000125'),
            amount: i % 2 === 0 ? -parseAmount('0.15') : parseAmount('0.14'),
            asset: 'USDC',
            periodAt: new Date(periodMs),
          }),
        );
      }
      for (let i = 0; i < PRIMARY_SEED.points; i += 1) {
        const atMs = nowMs - 89 * DAY_MS + Math.floor((i * 89 * DAY_MS) / PRIMARY_SEED.points);
        const wave = BigInt(Math.round(Math.sin(i / 45) * 1800 + (i / PRIMARY_SEED.points) * 4200)) * 10n ** 18n;
        insPoint.run(no, atMs, (targetBooked + wave).toString(), wave.toString());
      }
      for (let i = 0; i < PRIMARY_SEED.withdrawals; i += 1) {
        const atMs = nowMs - 80 * DAY_MS + Math.floor((i * 80 * DAY_MS) / PRIMARY_SEED.withdrawals);
        const atDate = new Date(atMs);
        const nonce = String(atMs * 10 + 3 + i);
        const wdKey = `ruler:wd:${primary.owner}:${i}`;
        const amount = parseAmount('250');
        insWithdrawal.run(
          no,
          nonce,
          0,
          atMs,
          freezeCodec({
            nonce,
            asset: 'USDC',
            amount,
            destination: primary.owner,
            status: 'done',
            fee: { known: true, value: 0n },
            networkFee: { known: true, value: parseAmount('1') },
            requestedAt: atDate,
            leftAt: atDate,
            arrivedAt: new Date(atMs + 10_000),
            arrivalSeconds: 10,
            txHash: sha256Hex(`ruler:wd:tx:${no}:${nonce}`),
          }),
        );
        const intent = { kind: 'withdraw', withdrawalKey: wdKey, asset: 'USDC', amount, destination: primary.owner };
        const prepared = buildPgPreparedAction({
          venueId,
          owner: primary.owner,
          signer: ownerSigner,
          intent,
          nonce,
          cloid: null,
          builderFee: null,
          preparedAt: atDate,
        });
        pgActions.push({
          userId: primary.userId,
          businessKey: wdKey,
          venueId,
          kind: 'withdraw',
          prepared,
          digest: prepared.digest,
          signature: { digest: prepared.digest, signature: `0x${'33'.repeat(65)}`, signedBy: ownerSigner.address },
          lastOutcome: { definite: true, accepted: true, venueRef: nonce, order: null, asOf: atDate },
          createdAt: atDate,
        });
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    db.close();
  }

  const verifyStore = new PracticeStore(sqliteFile);
  try {
    expect(verifyStore.load().length).toBeGreaterThanOrEqual(1);
  } finally {
    verifyStore.close();
  }
  return pgActions;
}

function seedTradePostgres({ pgActions, stateDir }) {
  const secrets = JSON.parse(fs.readFileSync(path.join(stateDir, 'secrets.json'), 'utf8'));
  const pgBin = localPgBin();
  const lines = ['BEGIN;'];
  for (let start = 0; start < pgActions.length; start += 100) {
    const chunk = pgActions.slice(start, start + 100);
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
}

// ── A/B Dist preparation & hot-swap via customer-dist.json ──

function stampArmHtml(dir, arm) {
  const indexPath = path.join(dir, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  html = html.replace(/<html\b([^>]*)>/i, (m, attrs) => {
    const clean = attrs.replace(/\s+data-ruler-arm="[^"]*"/g, '');
    return `<html${clean} data-ruler-arm="${arm}">`;
  });
  fs.writeFileSync(indexPath, html, 'utf8');
  return createHash('sha256').update(html).digest('hex').slice(0, 12);
}

function prepareAbDists() {
  expect(process.env.LOCAL_STACK_CUSTOMER_DIST ?? '', 'LOCAL_STACK_CUSTOMER_DIST must be unset for A/B hot-swap').toBe('');
  const baseDir = path.join(os.homedir(), 'bench-dists');
  const oldDir = path.join(baseDir, 'old');
  const newDir = path.join(baseDir, 'new');
  const ownDist = path.join(ROOT, 'apps', 'customer', 'dist');
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });

  // NEW = current checkout's prebuilt apps/customer/dist
  fs.cpSync(ownDist, newDir, { recursive: true });
  const newId = stampArmHtml(newDir, 'new');

  if (BASELINE_REF === 'SAME') {
    fs.cpSync(ownDist, oldDir, { recursive: true });
  } else {
    // Build OLD from BASELINE_REF without disturbing the live stack:
    // Fetch baseline commit, snapshot candidate apps/customer, checkout baseline apps/customer, build into oldDir, restore candidate.
    const backupDir = path.join(os.tmpdir(), `ruler-cand-src-${Date.now()}`);
    const custDir = path.join(ROOT, 'apps', 'customer');
    execFileSync('git', ['fetch', '--no-tags', '--depth=1', 'https://github.com/INTAFACED/intafaced.git', BASELINE_REF], {
      cwd: ROOT,
      stdio: 'pipe',
      timeout: 120_000,
    });
    fs.mkdirSync(backupDir, { recursive: true });
    for (const rel of ['src', 'index.html', 'vite.config.ts']) {
      fs.cpSync(path.join(custDir, rel), path.join(backupDir, rel), { recursive: true });
    }
    try {
      execFileSync(
        'git',
        ['checkout', 'FETCH_HEAD', '--', 'apps/customer/src', 'apps/customer/index.html', 'apps/customer/vite.config.ts'],
        {
          cwd: ROOT,
          stdio: 'pipe',
        },
      );
      execFileSync(path.join(custDir, 'node_modules', '.bin', 'vite'), ['build', '--outDir', oldDir], {
        cwd: custDir,
        stdio: 'pipe',
        timeout: 180_000,
        env: { ...process.env, LOCAL_STACK_FAST_FRONT: '1' },
      });
    } finally {
      for (const rel of ['src', 'index.html', 'vite.config.ts']) {
        fs.rmSync(path.join(custDir, rel), { recursive: true, force: true });
        fs.cpSync(path.join(backupDir, rel), path.join(custDir, rel), { recursive: true });
      }
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  }
  const oldId = stampArmHtml(oldDir, 'old');
  return { baseDir, oldDir, newDir, oldId, newId };
}

function selectDist(stateDir, dir) {
  const file = path.join(stateDir, 'customer-dist.json');
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ path: dir, setAt: new Date().toISOString(), from: 'ruler' }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function clearDistOverride(stateDir) {
  fs.rmSync(path.join(stateDir, 'customer-dist.json'), { force: true });
}

// ── In-browser measurement helpers ──

async function createArmContext(browser, { primary, chainId, viewport, clockOffsetMs = 0 }) {
  const context = await browser.newContext({
    viewport,
    storageState: localTestDeviceState(),
  });
  // Authenticate via API directly into context cookie jar (0ms UI overhead, empty localStorage, empty HTTP cache).
  const login = await context.request.post(`${ORIGIN}/api/identity/trpc/auth.login`, {
    data: { deviceKey: DEVICE_KEY, identifier: primary.who.email, password: primary.who.password },
    headers: { origin: ORIGIN },
    timeout: 30_000,
  });
  expect(login.status(), 'arm context login').toBe(200);

  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  await installTestWallet(page, { chainId, privateKey: primary.privateKey });
  // Mark TEST Wallet as already authorised for eth_accounts restore (mirrors a signed-in user's browser wallet with empty localStorage).
  await page.evaluate(() => window.__testWalletAuthorised(true));
  await page.addInitScript(
    ({ rdns, offset }) => {
      // Auto-connect the biggest account's TEST Wallet while keeping localStorage 100% empty.
      sessionStorage.setItem('if.web3.wallet', rdns);
      window.__rulerClockOffsetMs = offset;
      const origNow = Date.now.bind(Date);
      Date.now = () => origNow() + (window.__rulerClockOffsetMs || 0);
      // Track Long Animation Frames for main-thread jank reporting.
      window.__rulerLoafs = [];
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            window.__rulerLoafs.push({
              start: e.startTime,
              dur: e.duration,
              script: (e.scripts || []).reduce((s, x) => s + (x.duration || 0), 0),
            });
          }
        }).observe({ type: 'long-animation-frame', buffered: true });
      } catch {}
    },
    { rdns: TEST_WALLET.rdns, offset: clockOffsetMs },
  );
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.clearBrowserCache');
  return { context, page, cdp };
}

function attachTrafficSpy(page, cdp) {
  let httpReqs = 0;
  let httpBytes = 0;
  let httpTogetherParts = 0;
  let wsFrames = 0;
  let wsBytes = 0;
  let deskWsFrames = 0;
  let firstBookReqAt = null;
  let active = true;

  const onReq = (req) => {
    if (!active) return;
    httpReqs += 1;
    const u = req.url();
    if (u.includes('/api/v1/together')) {
      try {
        const parsed = new URL(u);
        const asks = parsed.searchParams.getAll('ask');
        httpTogetherParts += asks.length;
        if (firstBookReqAt === null && asks.some((a) => a.includes('/venue/book'))) firstBookReqAt = performance.now();
      } catch {}
    } else if (firstBookReqAt === null && u.includes('/api/v1/venue/book')) {
      firstBookReqAt = performance.now();
    }
  };
  const onRes = async (res) => {
    if (!active) return;
    const cl = Number(res.headers()['content-length'] || 0);
    if (cl > 0) {
      httpBytes += cl;
    } else {
      try {
        httpBytes += (await res.body()).length;
      } catch {}
    }
  };
  const inspectWsPayload = (payload) => {
    if (!active || typeof payload !== 'string') return;
    wsFrames += 1;
    wsBytes += Buffer.byteLength(payload, 'utf8');
    if (/"ch"\s*:\s*"(?:book|trades|candles)"/.test(payload)) {
      deskWsFrames += 1;
      if (firstBookReqAt === null && /"ch"\s*:\s*"book"/.test(payload)) firstBookReqAt = performance.now();
    }
  };
  const onWsSent = ({ response }) => inspectWsPayload(response?.payloadData);
  const onWsRecv = ({ response }) => inspectWsPayload(response?.payloadData);

  page.on('request', onReq);
  page.on('response', onRes);
  cdp.on('Network.webSocketFrameSent', onWsSent);
  cdp.on('Network.webSocketFrameReceived', onWsRecv);

  return {
    reset() {
      httpReqs = 0;
      httpBytes = 0;
      httpTogetherParts = 0;
      wsFrames = 0;
      wsBytes = 0;
      deskWsFrames = 0;
      firstBookReqAt = null;
    },
    read() {
      return {
        httpReqs,
        httpKB: round1(httpBytes / 1024),
        httpTogetherParts,
        wsFrames,
        wsKB: round1(wsBytes / 1024),
        deskWsFrames,
        firstBookReqAt,
      };
    },
    stop() {
      active = false;
      page.off('request', onReq);
      page.off('response', onRes);
      cdp.off('Network.webSocketFrameSent', onWsSent);
      cdp.off('Network.webSocketFrameReceived', onWsRecv);
    },
  };
}

async function readCdpMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
  return {
    taskMs: (map.TaskDuration ?? 0) * 1000,
    scriptMs: (map.ScriptDuration ?? 0) * 1000,
    layoutMs: (map.LayoutDuration ?? 0) * 1000,
    styleMs: (map.RecalcStyleDuration ?? 0) * 1000,
    layoutCount: map.LayoutCount ?? 0,
    heapMB: (map.JSHeapUsedSize ?? 0) / (1024 * 1024),
    nodes: map.Nodes ?? 0,
  };
}

async function waitHomeLive(page, isPhone = false) {
  try {
    await page.waitForFunction(
      (phone) => {
        const root = document.querySelector(phone ? '.ph' : '.glass');
        if (!root) return false;
        const home = [...root.querySelectorAll('.home')].find((el) => el.getClientRects().length > 0);
        if (!home) return false;
        const txt = home.innerText || '';
        const hasDollars = /\$[\d,]+\.\d{2}/.test(txt);
        const hasMarket = /BTC|Bitcoin/.test(txt);
        const notLoading = !/Checking your account|Loading…|Reading your trades/.test(txt);
        const bar = phone ? root.innerText : root.querySelector('.bar .who')?.innerText || '';
        const livePill = phone ? true : /\bLive\b/.test(bar) && !/Checking|Reading|Offline|Prices of/.test(bar);
        return hasDollars && hasMarket && notLoading && livePill;
      },
      isPhone,
      { timeout: 25_000 },
    );
  } catch (err) {
    const diag = await page
      .evaluate((phone) => {
        const root = document.querySelector(phone ? '.ph' : '.glass');
        const home = root ? [...root.querySelectorAll('.home')].find((el) => el.getClientRects().length > 0) : null;
        return {
          url: location.href,
          phone,
          hasRoot: Boolean(root),
          hasHome: Boolean(home),
          bar: root?.querySelector('.bar .who')?.innerText ?? null,
          homeHead: (home?.innerText ?? '').slice(0, 400),
          walletSession: sessionStorage.getItem('if.web3.wallet'),
        };
      }, isPhone)
      .catch(() => null);
    throw new Error(`waitHomeLive(phone=${isPhone}) failed: ${err?.message ?? err} | diag=${JSON.stringify(diag)}`);
  }
}

/**
 * Installs an exact in-browser observer anchored to the real pointerdown / mousedown timestamp (`e.timeStamp`).
 * Tracks every milestone up to the paint frame where the target condition holds.
 */
async function armBrowserProbe(page, kind) {
  await page.evaluate((targetKind) => {
    const probe = {
      kind: targetKind,
      started: 0,
      eventType: null,
      mountAt: null,
      boxesAt: null,
      bookDomAt: null,
      overlayDoneAt: null,
      liveBookAt: null,
      keyAt: null,
      readyAt: null,
      paintAt: null,
      bookPrice: null,
      dishonestStale: false,
      overlayCovered: false,
      earlyKeyKept: false,
      done: false,
    };
    window.__rulerProbe = probe;

    const overlayBlocks = () => {
      const overs = [...document.querySelectorAll('body > div')].filter((d) => d.style.zIndex === '100');
      return overs.some((d) => !d.hidden && d.style.pointerEvents !== 'none');
    };

    const checkDesk = () => {
      const summit = document.querySelector('.summit');
      if (!summit || summit.getClientRects().length === 0) return false;
      if (probe.mountAt === null) probe.mountAt = performance.now() - probe.started;
      const hasBox = document.querySelector('.summit .box:not([hidden]) .panel') !== null;
      if (hasBox && probe.boxesAt === null) probe.boxesAt = performance.now() - probe.started;

      const asks = [...document.querySelectorAll('.summit .depth.asks .level')].filter((el) => el.getClientRects().length > 0);
      const bids = [...document.querySelectorAll('.summit .depth.bids .level')].filter((el) => el.getClientRects().length > 0);
      const validPrice = (el) => /\d/.test(el.textContent || '');
      const hasBook = asks.length >= 2 && bids.length >= 2 && validPrice(asks[0]) && validPrice(bids[0]);
      if (hasBook && probe.bookDomAt === null) {
        probe.bookDomAt = performance.now() - probe.started;
        probe.bookPrice = bids[0].getAttribute('data-price') || bids[0].textContent;
      }

      const covered = overlayBlocks();
      probe.overlayCovered = covered;
      if (!covered && probe.overlayDoneAt === null) probe.overlayDoneAt = performance.now() - probe.started;

      const foot = document.querySelector('.summit .foot')?.innerText || '';
      const ladderStale = document.querySelector('.summit .ladder.before') !== null;
      const liveFoot = /Live prices/i.test(foot);
      const liveBook = hasBook && !covered && liveFoot && !ladderStale;
      if (liveBook && probe.liveBookAt === null) probe.liveBookAt = performance.now() - probe.started;

      const shortPressed = document.querySelector('.summit .ticket .side .short[aria-pressed="true"]') !== null;
      probe.earlyKeyKept = shortPressed;
      if (shortPressed && probe.keyAt === null) probe.keyAt = performance.now() - probe.started;

      if (targetKind === 'desk_key') return liveBook && shortPressed;
      return liveBook;
    };

    const checkRoom = (selector, rx, isPhone) => {
      const root = document.querySelector(isPhone ? '.ph' : '.glass');
      if (!root) return false;
      const el = [...root.querySelectorAll(selector)].find((n) => n.getClientRects().length > 0);
      if (!el) return false;
      const txt = el.innerText || '';
      if (/Opening…|Loading…|Checking your account/.test(txt)) return false;
      return rx.test(txt);
    };

    const isReady = () => {
      if (targetKind === 'desk_key' || targetKind === 'desk_click') return checkDesk();
      if (targetKind === 'home') return checkRoom('.home', /\$[\d,]+\.\d{2}/, false) && checkRoom('.home', /BTC|Bitcoin/, false);
      if (targetKind === 'markets')
        return (
          checkRoom('.markets', /BTC|Bitcoin/, false) &&
          checkRoom('.markets', /\d[\d,]*\.\d|\d{2,3},\d{3}/, false) &&
          document.querySelectorAll('.glass .markets .m-row').length >= 3
        );
      if (targetKind === 'money') return checkRoom('.money', /\$[\d,]+\.\d{2}/, false);
      if (targetKind === 'activity') return checkRoom('.activity', /BTC|ETH|SOL|AVAX|LINK|trade/i, false);
      if (targetKind === 'account') return checkRoom('.you.room', /Sign-ins and changes|How safe your account is|How you get in/, false);
      if (targetKind === 'phone_home') return checkRoom('.home', /\$[\d,]+\.\d{2}/, true);
      if (targetKind === 'phone_markets')
        return checkRoom('.markets', /BTC|Bitcoin/, true) && checkRoom('.markets', /\d[\d,]*\.\d|\d{2,3},\d{3}/, true);
      if (targetKind === 'phone_money') return checkRoom('.money', /\$[\d,]+\.\d{2}/, true);
      if (targetKind === 'phone_activity') return checkRoom('.activity', /BTC|ETH|SOL|AVAX|LINK|trade/i, true);
      return false;
    };

    const poll = () => {
      if (window.__rulerProbe !== probe || probe.done) return;
      if (performance.now() - probe.started > 20_000) return;
      if (isReady()) {
        if (probe.readyAt === null) probe.readyAt = performance.now() - probe.started;
        requestAnimationFrame(() => {
          if (window.__rulerProbe !== probe || probe.done) return;
          if (isReady()) {
            probe.paintAt = performance.now() - probe.started;
            probe.done = true;
          } else {
            requestAnimationFrame(poll);
          }
        });
        return;
      }
      requestAnimationFrame(poll);
    };

    const ac = new AbortController();
    const onPress = (e) => {
      if (window.__rulerProbe !== probe || probe.started) return;
      ac.abort();
      probe.started = e.timeStamp;
      probe.eventType = e.type;
      // Check synchronously on microtask & animation frames so sub-16ms transitions are captured accurately.
      queueMicrotask(() => {
        if (window.__rulerProbe === probe && !probe.done && isReady()) {
          probe.readyAt = performance.now() - probe.started;
        }
      });
      requestAnimationFrame(poll);
    };
    for (const ev of ['pointerdown', 'mousedown', 'keydown']) {
      document.addEventListener(ev, onPress, { capture: true, passive: true, signal: ac.signal });
    }
  }, kind);
}

async function finishBrowserProbe(page, timeoutMs = 15_000) {
  try {
    await page.waitForFunction(() => window.__rulerProbe?.done === true, null, { timeout: timeoutMs });
  } catch (err) {
    const diag = await page
      .evaluate(() => ({
        url: location.href,
        probe: window.__rulerProbe ?? null,
        bodyHead: (document.body?.innerText ?? '').slice(0, 400),
      }))
      .catch(() => null);
    throw new Error(`finishBrowserProbe failed: ${err?.message ?? err} | diag=${JSON.stringify(diag)}`);
  }
  return page.evaluate(() => {
    const p = window.__rulerProbe;
    const loafs = (window.__rulerLoafs || []).filter((f) => f.start + f.dur > p.started);
    const maxLoaf = loafs.reduce((m, f) => Math.max(m, f.dur), 0);
    return {
      paintMs: Math.round(p.paintAt),
      readyMs: Math.round(p.readyAt),
      mountMs: p.mountAt !== null ? Math.round(p.mountAt) : null,
      boxesMs: p.boxesAt !== null ? Math.round(p.boxesAt) : null,
      bookDomMs: p.bookDomAt !== null ? Math.round(p.bookDomAt) : null,
      overlayDoneMs: p.overlayDoneAt !== null ? Math.round(p.overlayDoneAt) : null,
      liveBookMs: p.liveBookAt !== null ? Math.round(p.liveBookAt) : null,
      keyMs: p.keyAt !== null ? Math.round(p.keyAt) : null,
      bookPrice: p.bookPrice,
      earlyKeyKept: p.earlyKeyKept,
      overlayCovered: p.overlayCovered,
      loafMaxMs: Math.round(maxLoaf),
      loafCount: loafs.length,
    };
  });
}

async function runSingleArm(browser, { arm, expectedArm, stateDir, distDir, primary, chainId }) {
  selectDist(stateDir, distDir);
  const loadBefore = hostLoad();
  const res = {
    arm,
    load1: loadBefore.load1,
    load5: loadBefore.load5,
    keyLosses: 0,
    honestyLosses: 0,
  };

  // ── 1. DESKTOP (1710x980): Cold Home -> Idle Cost -> First Visit Desk + 's' -> Repeat Desk -> All Rooms ──
  const desktop = await createArmContext(browser, { primary, chainId, viewport: { width: 1710, height: 980 } });
  const { page, cdp } = desktop;
  const spy = attachTrafficSpy(page, cdp);

  try {
    // Cold Home (empty cache & empty localStorage)
    const tHome0 = performance.now();
    await page.goto('/home', { waitUntil: 'domcontentloaded' });
    const actualArm = await page.evaluate(() => document.documentElement.dataset.rulerArm || '');
    expect(actualArm, `expected dist arm "${expectedArm}"`).toBe(expectedArm);

    await page.waitForSelector('.glass .door', { timeout: 20_000 });
    res.home_cold_shell_ms = Math.round(performance.now() - tHome0);
    await waitHomeLive(page, false);
    res.home_cold_live_ms = Math.round(performance.now() - tHome0);
    const coldNet = spy.read();
    res.home_cold_wire_kb = coldNet.httpKB;
    res.home_cold_reqs = coldNet.httpReqs;
    res.home_cold_loaf_ms = await page.evaluate(() => Math.round((window.__rulerLoafs || []).reduce((s, f) => s + f.dur, 0)));

    // Wait 500ms for post-load micro-bursts to settle, then measure 4s steady IDLE Home cost
    await page.waitForTimeout(500);
    spy.reset();
    const m0 = await readCdpMetrics(cdp);
    await page.waitForTimeout(IDLE_WINDOW_MS);
    const m1 = await readCdpMetrics(cdp);
    const idleNet = spy.read();
    res.idle_home_cpu_ms = round1(m1.taskMs - m0.taskMs);
    res.idle_home_script_ms = round1(m1.scriptMs - m0.scriptMs);
    res.idle_home_layout_ms = round1(m1.layoutMs - m0.layoutMs);
    res.idle_home_style_ms = round1(m1.styleMs - m0.styleMs);
    res.idle_home_layout_count = m1.layoutCount - m0.layoutCount;
    res.idle_home_heap_mb = round1(m1.heapMB);
    res.idle_home_dom_nodes = m1.nodes;
    res.idle_home_http_reqs = idleNet.httpReqs;
    res.idle_home_http_kb = idleNet.httpKB;
    res.idle_home_ws_frames = idleNet.wsFrames;
    res.idle_home_ws_kb = idleNet.wsKB;
    res.idle_home_desk_ws_frames = idleNet.deskWsFrames;

    // First-visit Home -> Desk + immediate 's' key (press -> live book + Short selected)
    // Position mouse away from Door first so no accidental hover prefetch leaks into cold click unless tested intentionally.
    await page.mouse.move(850, 490);
    spy.reset();
    await armBrowserProbe(page, 'desk_key');
    const clickWall = performance.now();
    await page.getByRole('button', { name: 'Open the desk' }).click();
    await page.keyboard.press('s');
    let firstDesk;
    try {
      firstDesk = await finishBrowserProbe(page, 18_000);
    } catch {
      const diag = await page.evaluate(() => ({
        short: document.querySelector('.summit .ticket .side .short[aria-pressed="true"]') !== null,
        levels: document.querySelectorAll('.summit .level').length,
        foot: document.querySelector('.summit .foot')?.innerText || '',
        overlayHidden: [...document.querySelectorAll('body > div')].every((d) => d.style.zIndex !== '100' || d.hidden),
      }));
      res.keyLosses += diag.short ? 0 : 1;
      throw new Error(`first_visit_desk_key timed out (${arm}): ${JSON.stringify(diag)}`);
    }
    const firstNet = spy.read();
    const firstEval = evaluateDeskOutcome({
      liveBookVisible: firstDesk.liveBookMs !== null,
      earlyKeyExpected: true,
      earlyKeyKept: firstDesk.earlyKeyKept,
      dishonestStale: false,
      overlayCovered: firstDesk.overlayCovered,
    });
    if (!firstEval.ok) res.keyLosses += 1;
    res.desk_first_visit_key_ms = firstDesk.paintMs;
    res.desk_first_mount_ms = firstDesk.mountMs;
    res.desk_first_boxes_ms = firstDesk.boxesMs;
    res.desk_first_book_req_ms = firstNet.firstBookReqAt !== null ? Math.max(0, Math.round(firstNet.firstBookReqAt - clickWall)) : null;
    res.desk_first_book_dom_ms = firstDesk.bookDomMs;
    res.desk_first_overlay_ms = firstDesk.overlayDoneMs;
    res.desk_first_key_ms = firstDesk.keyMs;
    res.desk_first_loaf_ms = firstDesk.loafMaxMs;

    // Desk -> Home
    await armBrowserProbe(page, 'home');
    await page.locator('.summit .topbar button[aria-label="Home"]').click();
    const backHome = await finishBrowserProbe(page, 15_000);
    res.desk_to_home_ms = backHome.paintMs;

    // Repeat visit Home -> Desk (click WITHOUT early key bypass -> wait live book & overlay clear -> press 's')
    await page.mouse.move(850, 490);
    await armBrowserProbe(page, 'desk_click');
    await page.getByRole('button', { name: 'Open the desk' }).click();
    const repeatDesk = await finishBrowserProbe(page, 15_000);
    res.desk_repeat_click_ms = repeatDesk.paintMs;
    res.desk_repeat_overlay_ms = repeatDesk.overlayDoneMs;
    res.desk_repeat_book_dom_ms = repeatDesk.bookDomMs;
    // Flip back to Buy first if needed, then press 's' and time key acceptance
    const alreadyShort = await page.locator('.summit .ticket .side .short[aria-pressed="true"]').count();
    if (alreadyShort > 0) {
      await page.keyboard.press('b');
      await page.locator('.summit .ticket .side .long[aria-pressed="true"]').waitFor({ state: 'visible', timeout: 3_000 });
    }
    const tKey0 = performance.now();
    await page.keyboard.press('s');
    await page.locator('.summit .ticket .side .short[aria-pressed="true"]').waitFor({ state: 'visible', timeout: 3_000 });
    res.desk_repeat_key_ms = Math.round(performance.now() - tKey0);

    // Return to Home, then walk EVERY Desktop room: Markets -> Money -> Activity -> Account -> Home
    await armBrowserProbe(page, 'home');
    await page.locator('.summit .topbar button[aria-label="Home"]').click();
    await finishBrowserProbe(page, 15_000);

    const clickRail = async (label, probeKind) => {
      await armBrowserProbe(page, probeKind);
      await page
        .locator('.glass nav.rail button')
        .filter({ has: page.locator('small', { hasText: new RegExp(`^${label}$`) }) })
        .click();
      return (await finishBrowserProbe(page, 15_000)).paintMs;
    };
    res.room_markets_ms = await clickRail('Markets', 'markets');
    res.room_money_ms = await clickRail('Money', 'money');
    res.room_activity_ms = await clickRail('Activity', 'activity');

    await armBrowserProbe(page, 'account');
    await page.locator('.glass .me > button', { has: page.locator('.me-name') }).click();
    res.room_account_ms = (await finishBrowserProbe(page, 15_000)).paintMs;

    res.room_home_return_ms = await clickRail('Home', 'home');

    // No-click hover/leave + focus/blur pass on Door (per BYTE WINS): abandoned hover/focus must emit 0 Desk WS subscribes and 0 /venue/book HTTP reads.
    await page.waitForTimeout(150);
    spy.reset();
    const doorBtn = page.getByRole('button', { name: 'Open the desk' });
    await doorBtn.hover();
    await page.waitForTimeout(150);
    await page.mouse.move(850, 490);
    await page.waitForTimeout(100);
    await doorBtn.focus();
    await page.waitForTimeout(150);
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
    await page.waitForTimeout(100);
    const abandonNet = spy.read();
    res.abandoned_door_desk_ws_frames = abandonNet.deskWsFrames;
    res.abandoned_door_book_reqs = abandonNet.firstBookReqAt !== null ? 1 : 0;
  } finally {
    spy.stop();
    await desktop.context.close();
  }

  // ── 2. AFTER 1 HOUR ASLEEP (loaded at T-1h, hidden, woken at T=now matching server clock) ──
  const sleepCtx = await createArmContext(browser, { primary, chainId, viewport: { width: 1710, height: 980 }, clockOffsetMs: -HOUR_MS });
  try {
    const sp = sleepCtx.page;
    await sp.goto('/home', { waitUntil: 'domcontentloaded' });
    await waitHomeLive(sp, false);

    // Put tab to sleep at T - 1h
    await sp.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await sp.waitForTimeout(100);

    // Wake 1 hour later (clockOffsetMs = 0 -> real server time T) and immediately click Desk + 's'
    const homeWakeRes = sp.waitForResponse(
      (r) => /\/api\/v1\/(together|venue\/positions|venue\/account|venue\/book)/.test(r.url()) && r.status() === 200,
      { timeout: 15_000 },
    );
    await sp.evaluate(() => {
      window.__rulerClockOffsetMs = 0;
      Reflect.deleteProperty(document, 'hidden');
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await armBrowserProbe(sp, 'desk_key');
    await sp.getByRole('button', { name: 'Open the desk' }).click();
    await sp.keyboard.press('s');
    await homeWakeRes;
    const wakeDesk = await finishBrowserProbe(sp, 18_000);
    res.desk_wake_1h_ms = wakeDesk.paintMs;
    if (!wakeDesk.earlyKeyKept) res.keyLosses += 1;

    // Now test sleeping 1 hour while already ON Desk (loaded at T-1h so every read/WS stamp is truly 1h old on wake).
    await sp.evaluate((offset) => {
      window.__rulerClockOffsetMs = offset;
    }, -HOUR_MS);
    await sp.goto('/trade/futures', { waitUntil: 'domcontentloaded' });
    await sp.waitForFunction(
      () =>
        document.querySelectorAll('.summit .level').length >= 4 &&
        /Live prices/i.test(document.querySelector('.summit .foot')?.innerText || '') &&
        !document.querySelector('.summit .ladder.before'),
      null,
      { timeout: 18_000 },
    );
    await sp.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await sp.waitForTimeout(100);

    const deskWakeRes = sp.waitForResponse(
      (r) => /\/api\/v1\/(together|venue\/positions|venue\/account|venue\/book)/.test(r.url()) && r.status() === 200,
      { timeout: 15_000 },
    );
    const tWakeDesk0 = performance.now();
    await sp.evaluate(() => {
      window.__rulerClockOffsetMs = 0;
      Reflect.deleteProperty(document, 'hidden');
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await deskWakeRes;

    await sp.waitForFunction(
      () =>
        document.querySelectorAll('.summit .level').length >= 4 &&
        /Live prices/i.test(document.querySelector('.summit .foot')?.innerText || '') &&
        !document.querySelector('.summit .ladder.before'),
      null,
      { timeout: 18_000 },
    );
    await sp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    res.desk_wake_on_desk_ms = Math.round(performance.now() - tWakeDesk0);

    // Dedicated honesty check: sleep 1 hour on Desk, hold /api/v1/ replies briefly while React commits wake,
    // and assert 1-hour-old figures DO NOT falsely claim "Live prices" before fresh replies arrive.
    await sp.evaluate((offset) => {
      window.__rulerClockOffsetMs = offset;
    }, -HOUR_MS);
    await sp.goto('/trade/futures', { waitUntil: 'domcontentloaded' });
    await sp.waitForFunction(
      () =>
        document.querySelectorAll('.summit .level').length >= 4 &&
        /Live prices/i.test(document.querySelector('.summit .foot')?.innerText || ''),
      null,
      { timeout: 18_000 },
    );
    let releaseHold = () => {};
    const holdGate = new Promise((resolve) => {
      releaseHold = resolve;
    });
    const holdHandler = async (route) => {
      await holdGate;
      await route.continue().catch(() => {});
    };
    await sp.route('**/api/v1/**', holdHandler);
    try {
      await sp.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await sp.waitForTimeout(100);
      const staleFoot = await sp.evaluate(
        () =>
          new Promise((resolve) => {
            window.__rulerClockOffsetMs = 0;
            Reflect.deleteProperty(document, 'hidden');
            Reflect.deleteProperty(document, 'visibilityState');
            document.dispatchEvent(new Event('visibilitychange'));
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                resolve(document.querySelector('.summit .foot')?.innerText || '');
              }),
            );
          }),
      );
      if (/\bLive prices\b/i.test(staleFoot)) res.honestyLosses += 1;
    } finally {
      releaseHold();
      await sp.unrouteAll({ behavior: 'ignoreErrors' });
    }
  } finally {
    await sleepCtx.context.close();
  }

  // ── 3. PHONE (393x852): Cold Home -> Markets -> Money -> Activity -> Home ──
  const phone = await createArmContext(browser, { primary, chainId, viewport: { width: 393, height: 852 } });
  try {
    const pp = phone.page;
    const tPh0 = performance.now();
    await pp.goto('/home', { waitUntil: 'domcontentloaded' });
    await waitHomeLive(pp, true);
    res.phone_home_cold_ms = Math.round(performance.now() - tPh0);

    const clickDock = async (label, probeKind) => {
      await armBrowserProbe(pp, probeKind);
      await pp
        .locator('.ph nav.rooms button')
        .filter({ has: pp.locator('small', { hasText: new RegExp(`^${label}$`) }) })
        .click();
      return (await finishBrowserProbe(pp, 15_000)).paintMs;
    };
    res.phone_markets_ms = await clickDock('Markets', 'phone_markets');
    res.phone_money_ms = await clickDock('Money', 'phone_money');
    res.phone_activity_ms = await clickDock('Activity', 'phone_activity');
    res.phone_home_return_ms = await clickDock('Home', 'phone_home');
  } finally {
    await phone.context.close();
  }

  res.load1After = hostLoad().load1;
  return res;
}

// ── Quiet-runner signed-in filled-account 50 ms visual entrance capture (BEFORE vs AFTER) ──

const CAPTURE_TRANSITIONS = [
  { id: 'first-home-to-desk', title: 'First visit: Home -> Desk' },
  { id: 'first-desk-to-home', title: 'First visit: Desk -> Home' },
  { id: 'repeat-home-to-desk', title: 'Repeated visit: Home -> Desk' },
  { id: 'repeat-desk-to-home', title: 'Repeated visit: Desk -> Home' },
];
const CAPTURE_OFFSETS = Array.from({ length: 21 }, (_, i) => i * 50); // 0..1000 ms every 50 ms

async function captureFilledArm(browser, { arm, stateDir, distDir, primary, chainId, outRoot }) {
  applyDistOverride(stateDir, distDir);
  const { context, page, cdp } = await createArmContext(browser, {
    primary,
    chainId,
    viewport: { width: 1440, height: 900 },
  });

  const frames = [];
  let seq = 0;
  let recording = false;
  let clockOffsetEpochMs = 0;

  cdp.on('Page.screencastFrame', (ev) => {
    const frameSeq = ++seq;
    const arriveMs = Date.now();
    const cdpTsMs = typeof ev.metadata?.timestamp === 'number' ? ev.metadata.timestamp * 1000 : null;
    if (recording) {
      frames.push({ seq: frameSeq, cdpTsMs, arriveMs, data: ev.data });
    }
    void cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
  });

  try {
    await page.goto(`${ORIGIN}/home`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await waitHomeLive(page, false);
    // Let Home finish any initial animations/liquid settle cleanly before recording.
    await page.waitForTimeout(1_200);
    await page.mouse.move(720, 450);
    await page.waitForTimeout(300);

    // Verify we are truly signed in on the filled 90-day account (never a visitor/guest).
    const signedInCheck = await page.evaluate(() => ({
      text: (document.body.innerText || '').slice(0, 600),
      hasSignInButton: Array.from(document.querySelectorAll('button')).some((b) => /^Sign in$/i.test((b.textContent || '').trim())),
    }));
    expect(signedInCheck.hasSignInButton, `${arm}: must be signed in on filled account, not guest`).toBe(false);

    // Stamp exact renderer press epoch on mousedown/pointerdown so click time & CDP timestamps share the same wall clock.
    await page.evaluate(() => {
      window.__pressEpoch = 0;
      window.addEventListener(
        'mousedown',
        () => {
          window.__pressEpoch = Date.now();
        },
        { capture: true },
      );
    });

    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 86,
      maxWidth: 1440,
      maxHeight: 900,
      everyNthFrame: 1,
    });
    await page.waitForTimeout(200);

    // Calibrate CDP timestamp clock against Node/Browser Date.now()
    const tStartEpoch = Date.now();
    recording = true;
    await page.waitForTimeout(300);

    const waitDeskFilled = () =>
      page.waitForFunction(
        () => {
          const summit = document.querySelector('.summit');
          if (!summit || summit.getClientRects().length === 0) return false;
          const asks = [...document.querySelectorAll('.summit .depth.asks .level')].filter((el) => el.getClientRects().length > 0);
          const bids = [...document.querySelectorAll('.summit .depth.bids .level')].filter((el) => el.getClientRects().length > 0);
          const foot = document.querySelector('.summit .foot')?.innerText || '';
          return asks.length >= 2 && bids.length >= 2 && /Live prices/i.test(foot);
        },
        null,
        { timeout: 25_000 },
      );

    const waitHomeVisible = () =>
      page.waitForFunction(() => [...document.querySelectorAll('.glass .home')].some((el) => el.getClientRects().length > 0), null, {
        timeout: 25_000,
      });

    async function clickExact(locator) {
      const box = await locator.boundingBox();
      expect(box, `${arm}: target button boundingBox`).toBeTruthy();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.waitForTimeout(50);
      await page.evaluate(() => {
        window.__pressEpoch = 0;
      });
      const beforeClick = Date.now();
      await page.mouse.down();
      await page.mouse.up();
      const rendererPress = await page.evaluate(() => window.__pressEpoch || Date.now());
      return { beforeClick, pressEpoch: rendererPress || beforeClick };
    }

    const marks = {};

    // 1. First visit: Home -> Desk (clean click, NO stray keypress)
    const m1 = await clickExact(page.getByRole('button', { name: 'Open the desk' }));
    await waitDeskFilled();
    marks['first-home-to-desk'] = { pressEpoch: m1.pressEpoch, liveMs: Date.now() - m1.pressEpoch };
    // Confirm Desk shows real positions/equity (never "Sign in to see it").
    const deskCheck = await page.evaluate(() => ({
      hasSignInPrompt: /Sign in to see it/i.test(document.body.innerText || ''),
      positionsRows: document.querySelectorAll('.summit tr[data-market]').length,
    }));
    expect(deskCheck.hasSignInPrompt, `${arm}: Desk must show filled account, not guest`).toBe(false);
    await page.waitForTimeout(1_300);

    // 2. First visit: Desk -> Home
    await page.mouse.move(720, 450);
    await page.waitForTimeout(200);
    const m2 = await clickExact(page.locator('.summit .topbar button[aria-label="Home"]'));
    await waitHomeVisible();
    marks['first-desk-to-home'] = { pressEpoch: m2.pressEpoch, liveMs: Date.now() - m2.pressEpoch };
    await page.waitForTimeout(1_200);

    // 3. Repeated visit: Home -> Desk
    await page.mouse.move(720, 450);
    await page.waitForTimeout(200);
    const m3 = await clickExact(page.getByRole('button', { name: 'Open the desk' }));
    await waitDeskFilled();
    marks['repeat-home-to-desk'] = { pressEpoch: m3.pressEpoch, liveMs: Date.now() - m3.pressEpoch };
    await page.waitForTimeout(1_200);

    // 4. Repeated visit: Desk -> Home
    await page.mouse.move(720, 450);
    await page.waitForTimeout(200);
    const m4 = await clickExact(page.locator('.summit .topbar button[aria-label="Home"]'));
    await waitHomeVisible();
    marks['repeat-desk-to-home'] = { pressEpoch: m4.pressEpoch, liveMs: Date.now() - m4.pressEpoch };
    await page.waitForTimeout(1_200);

    recording = false;
    await cdp.send('Page.stopScreencast');

    // Sort strictly by CDP timestamp (or arrival sequence) — guaranteed zero out-of-order frames.
    frames.sort((a, b) => (a.cdpTsMs !== null && b.cdpTsMs !== null ? a.cdpTsMs - b.cdpTsMs : a.seq - b.seq));
    // Measure average offset between cdpTsMs and arriveMs (in case monotonic/wall skew exists)
    const valid = frames.filter((f) => f.cdpTsMs !== null);
    if (valid.length) {
      const diffs = valid.map((f) => f.arriveMs - f.cdpTsMs).sort((a, b) => a - b);
      // Use minimum arriveMs - cdpTsMs (~IPC latency ~5ms) only if clocks differ by >5s; otherwise cdpTsMs IS wall epoch ms!
      const medianDiff = diffs[Math.floor(diffs.length / 2)];
      clockOffsetEpochMs = Math.abs(medianDiff) > 5_000 ? medianDiff : 0;
    }

    const rawDir = path.join(outRoot, `raw-${arm}`);
    fs.mkdirSync(rawDir, { recursive: true });
    const norm = frames.map((f, i) => {
      const epochMs = f.cdpTsMs !== null ? Math.round(f.cdpTsMs + clockOffsetEpochMs) : f.arriveMs;
      const relMs = Math.max(0, epochMs - tStartEpoch);
      const file = path.join(rawDir, `f_${String(i).padStart(4, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
      return { idx: i, epochMs, relMs, file: path.relative(outRoot, file), absFile: file, size: f.data.length };
    });
    for (let i = 1; i < norm.length; i += 1) {
      if (norm[i].epochMs < norm[i - 1].epochMs) {
        norm[i].epochMs = norm[i - 1].epochMs;
        norm[i].relMs = norm[i - 1].relMs;
      }
    }

    // Write per-transition 50 ms slices anchored to pressEpoch (plus pre-frame -50 ms) AND raw timeline metadata.
    const transitions = {};
    for (const tr of CAPTURE_TRANSITIONS) {
      const m = marks[tr.id];
      const trDir = path.join(outRoot, 'frames', tr.id, arm);
      fs.mkdirSync(trDir, { recursive: true });

      const pickAt = (epochTarget) => {
        let chosen = norm[0];
        for (const f of norm) {
          if (f.epochMs <= epochTarget) chosen = f;
          else break;
        }
        return chosen;
      };

      const pre = pickAt(m.pressEpoch - 50);
      fs.copyFileSync(pre.absFile, path.join(trDir, 'pre.jpg'));

      const sliced = [];
      for (const off of CAPTURE_OFFSETS) {
        const chosen = pickAt(m.pressEpoch + off);
        const name = `${String(off).padStart(4, '0')}ms.jpg`;
        fs.copyFileSync(chosen.absFile, path.join(trDir, name));
        sliced.push({ offsetMs: off, actualDeltaMs: chosen.epochMs - m.pressEpoch, idx: chosen.idx, file: name });
      }
      transitions[tr.id] = {
        pressRelMs: m.pressEpoch - tStartEpoch,
        liveMs: m.liveMs,
        preIdx: pre.idx,
        sliced,
      };
    }

    return {
      arm,
      load: hostLoad(),
      frameCount: norm.length,
      clockOffsetEpochMs,
      positionsRows: deskCheck.positionsRows,
      transitions,
      frames: norm.map(({ idx, relMs, file, size }) => ({ idx, relMs, file, size })),
    };
  } finally {
    await context.close();
  }
}

test(`ALREADY OPEN filled-account Desk entrance capture (50 ms frames, baseline=${BASELINE_REF})`, async ({ browser }) => {
  test.setTimeout(900_000);

  const [{ PracticeStore }, { parseAmount }] = await Promise.all([
    import(pathToFileURL(path.join(ROOT, 'packages/venue-practice/dist/index.js')).href),
    import(pathToFileURL(path.join(ROOT, 'packages/ledger-client/dist/money.js')).href),
  ]);

  const primary = await createPrimaryBigTrader();
  const statusRes = await timedFetch(`${EDGE}/api/v1/venue/status`, { token: primary.token, timeoutMs: 30_000 });
  expect(statusRes.status).toBe(200);
  const venueId = statusRes.body.venue.id;
  const builderAddress = statusRes.body.builder?.address ?? statusRes.body.builderAddress ?? null;

  await waitUntilMarketsAndWsReady(primary.token);
  await setupTradingPermissions(primary, builderAddress);

  const stateDir = localStackState();
  const sqliteFile = practiceAccountsFile(stateDir);
  await stopService('test-venue');
  const pgActions = seedBigAccountSqlite({ sqliteFile, venueId, primary, builderAddress, parseAmount, PracticeStore });
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'practice-test' });
  await restartService('ws');
  await waitUntilMarketsAndWsReady(primary.token);
  seedTradePostgres({ pgActions, stateDir });

  const dists = prepareAbDists();
  const outRoot = '/tmp/intafaced-real-app/results/desk-entrance';
  fs.rmSync(outRoot, { recursive: true, force: true });
  fs.mkdirSync(outRoot, { recursive: true });

  let before;
  let after;
  try {
    before = await captureFilledArm(browser, {
      arm: 'before',
      stateDir,
      distDir: dists.oldDir,
      primary,
      chainId: TEST_CHAIN_ID,
      outRoot,
    });
    after = await captureFilledArm(browser, {
      arm: 'after',
      stateDir,
      distDir: dists.newDir,
      primary,
      chainId: TEST_CHAIN_ID,
      outRoot,
    });
  } finally {
    clearDistOverride(stateDir);
    fs.rmSync(dists.baseDir, { recursive: true, force: true });
  }

  const manifest = {
    capturedAt: new Date().toISOString(),
    baselineRef: BASELINE_REF,
    load: hostLoad(),
    before,
    after,
  };
  fs.writeFileSync(path.join(outRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(
    'DESK_ENTRANCE_CAPTURE_SUMMARY',
    JSON.stringify({
      load: manifest.load,
      before: {
        frameCount: before.frameCount,
        positionsRows: before.positionsRows,
        liveMs: Object.fromEntries(Object.entries(before.transitions).map(([k, v]) => [k, v.liveMs])),
      },
      after: {
        frameCount: after.frameCount,
        positionsRows: after.positionsRows,
        liveMs: Object.fromEntries(Object.entries(after.transitions).map(([k, v]) => [k, v.liveMs])),
      },
    }),
  );
});
