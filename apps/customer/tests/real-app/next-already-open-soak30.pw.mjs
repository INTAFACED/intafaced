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

// ── 30-minute AFTER soak on #18683 (10 Home <-> Desk roundtrips + minutes 28-31 click & ticket-digit proof) ──

async function gcSample(cdp, label, t0) {
  await cdp.send('HeapProfiler.enable').catch(() => {});
  await cdp.send('HeapProfiler.collectGarbage');
  await new Promise((r) => setTimeout(r, 150));
  await cdp.send('HeapProfiler.collectGarbage');
  const [{ metrics }, dom] = await Promise.all([cdp.send('Performance.getMetrics'), cdp.send('Memory.getDOMCounters').catch(() => null)]);
  const byName = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
  return {
    label,
    elapsedSec: Math.round((Date.now() - t0) / 1000),
    load1: hostLoad().load1,
    jsHeapUsedMB: Number(((byName.JSHeapUsedSize || 0) / (1024 * 1024)).toFixed(2)),
    jsHeapTotalMB: Number(((byName.JSHeapTotalSize || 0) / (1024 * 1024)).toFixed(2)),
    nodes: dom?.nodes ?? byName.Nodes ?? 0,
    jsEventListeners: dom?.jsEventListeners ?? byName.JSEventListeners ?? 0,
    documents: dom?.documents ?? byName.Documents ?? 0,
  };
}

test('ALREADY OPEN #18683 30-minute 10-roundtrip soak & minutes 28-31 responsiveness proof', async ({ browser }) => {
  test.setTimeout(2_250_000); // 37.5 min ceiling for 30.5-min soak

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

  const outDir = '/tmp/intafaced-real-app/results/soak30';
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const { context, page, cdp } = await createArmContext(browser, {
    primary,
    chainId: TEST_CHAIN_ID,
    viewport: { width: 1440, height: 900 },
  });
  await cdp.send('Performance.enable');

  const waitDeskLive = async () => {
    await page.waitForFunction(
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
  };

  const waitHomeVisible = async () => {
    await page.waitForFunction(() => [...document.querySelectorAll('.glass .home')].some((el) => el.getClientRects().length > 0), null, {
      timeout: 25_000,
    });
  };

  const goDesk = async () => {
    const t = performance.now();
    await page.getByRole('button', { name: 'Open the desk' }).click({ timeout: 20_000 });
    await waitDeskLive();
    return Math.round(performance.now() - t);
  };

  const goHome = async () => {
    const t = performance.now();
    await page.locator('.summit .topbar button[aria-label="Home"]').click({ timeout: 20_000 });
    await waitHomeVisible();
    return Math.round(performance.now() - t);
  };

  const samples = [];
  const clickTimings = [];
  const t0 = Date.now();
  const DWELL_MS = 90_000; // 90s on Desk + 90s on Home = 3 min per trip -> 10 trips = ~30 min

  try {
    await page.goto(`${ORIGIN}/home`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await waitHomeLive(page, false);
    await page.waitForTimeout(1_000);
    samples.push(await gcSample(cdp, 'home_init', t0));
    console.log('SOAK30_SAMPLE', JSON.stringify(samples.at(-1)));

    // Trips 1..9: 9 full Home -> Desk (90s) -> Home (90s) roundtrips = ~27 minutes
    for (let trip = 1; trip <= 9; trip += 1) {
      const toDeskMs = await goDesk();
      await page.waitForTimeout(DWELL_MS);
      const deskSample = await gcSample(cdp, `trip_${trip}_desk`, t0);
      samples.push(deskSample);

      const toHomeMs = await goHome();
      await page.waitForTimeout(DWELL_MS);
      const homeSample = await gcSample(cdp, `trip_${trip}_home`, t0);
      samples.push(homeSample);

      clickTimings.push({ trip, toDeskMs, toHomeMs });
      console.log(
        'SOAK30_TRIP',
        JSON.stringify({
          trip,
          elapsedMin: Number((homeSample.elapsedSec / 60).toFixed(1)),
          toDeskMs,
          toHomeMs,
          deskHeapMB: deskSample.jsHeapUsedMB,
          deskNodes: deskSample.nodes,
          deskListeners: deskSample.jsEventListeners,
          homeHeapMB: homeSample.jsHeapUsedMB,
          homeNodes: homeSample.nodes,
          homeListeners: homeSample.jsEventListeners,
          load1: homeSample.load1,
        }),
      );
    }

    // Ensure we are past 28.0 minutes before starting the minutes 28-31 responsiveness proof!
    const waitTo28Min = 28 * 60_000 - (Date.now() - t0);
    if (waitTo28Min > 0) await page.waitForTimeout(waitTo28Min);

    // ── Minutes 28-31 Proof (Trip 10) ──
    const min28StartSec = Math.round((Date.now() - t0) / 1000);

    // 1. Click on Home (Markets -> Home -> Door to Desk)
    const homeClickT = performance.now();
    await page
      .locator('.glass nav.rail button')
      .filter({ has: page.locator('small', { hasText: /^Markets$/ }) })
      .click({ timeout: 15_000 });
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.glass .markets')].some((el) => el.getClientRects().length > 0) &&
        document.querySelectorAll('.glass .markets .m-row').length >= 3,
      null,
      { timeout: 15_000 },
    );
    await page
      .locator('.glass nav.rail button')
      .filter({ has: page.locator('small', { hasText: /^Home$/ }) })
      .click({ timeout: 15_000 });
    await waitHomeVisible();
    const homeClickMs = Math.round(performance.now() - homeClickT);
    await page.screenshot({ path: path.join(outDir, 'min28-home-answered.png') });

    const toDesk10Ms = await goDesk();
    await page.waitForTimeout(75_000);

    // 2. Click on Desk (Sell/Short toggle in Ticket + ETH-PERP then BTC-PERP in Watchlist)
    const deskClickT = performance.now();
    const shortBtn = page.locator('.summit .ticket .side button', { hasText: /Sell/i });
    await shortBtn.click({ timeout: 15_000 });
    await expect(shortBtn).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
    const ethRow = page.locator('.summit .watch button.watchrow', { hasText: /ETH/i }).first();
    await ethRow.click({ timeout: 15_000 });
    await page.waitForFunction(() => /ETH/i.test(document.querySelector('.summit .ticket')?.textContent || ''), null, {
      timeout: 10_000,
    });
    const btcRow = page.locator('.summit .watch button.watchrow', { hasText: /BTC/i }).first();
    await btcRow.click({ timeout: 15_000 });
    await page.waitForFunction(() => /BTC/i.test(document.querySelector('.summit .ticket')?.textContent || ''), null, {
      timeout: 10_000,
    });
    const deskClickMs = Math.round(performance.now() - deskClickT);

    // 3. Type a digit in the Ticket (focus Ticket size input, type '5', verify it holds '5')
    const ticketKeyT = performance.now();
    const sizeInput = page.locator('.summit .ticket form.orderForm input').first();
    await sizeInput.click({ timeout: 15_000 });
    await sizeInput.fill('');
    await sizeInput.press('5');
    await expect(sizeInput).toHaveValue(/5/, { timeout: 10_000 });
    const typedValue = await sizeInput.inputValue();
    const ticketDigitMs = Math.round(performance.now() - ticketKeyT);
    await page.screenshot({ path: path.join(outDir, 'min30-desk-ticket-digit.png') });

    const desk10Sample = await gcSample(cdp, 'trip_10_desk', t0);
    samples.push(desk10Sample);

    // Return to Home after minute 30 and take final GC'd Home sample
    const toHome10Ms = await goHome();
    const waitTo30Min = 30 * 60_000 - (Date.now() - t0);
    if (waitTo30Min > 0) await page.waitForTimeout(waitTo30Min);
    const home10Sample = await gcSample(cdp, 'trip_10_home_final', t0);
    samples.push(home10Sample);
    await page.screenshot({ path: path.join(outDir, 'min30-home-final.png') });

    const summary = {
      passed: true,
      totalElapsedSec: home10Sample.elapsedSec,
      totalElapsedMin: Number((home10Sample.elapsedSec / 60).toFixed(2)),
      min28StartSec,
      responsiveness: {
        homeClickMs,
        toDesk10Ms,
        deskClickMs,
        ticketDigitMs,
        typedValue,
        toHome10Ms,
      },
      trip1Desk: samples.find((s) => s.label === 'trip_1_desk'),
      trip1Home: samples.find((s) => s.label === 'trip_1_home'),
      trip10Desk: desk10Sample,
      trip10Home: home10Sample,
      clickTimings,
      samples,
    };
    fs.writeFileSync(path.join(outDir, 'soak30-summary.json'), JSON.stringify(summary, null, 2));
    console.log(
      'SOAK30_FINAL_SUMMARY',
      JSON.stringify({
        passed: summary.passed,
        totalElapsedMin: summary.totalElapsedMin,
        responsiveness: summary.responsiveness,
        trip1Home: summary.trip1Home,
        trip10Home: summary.trip10Home,
        trip1Desk: summary.trip1Desk,
        trip10Desk: summary.trip10Desk,
      }),
    );
  } catch (err) {
    await page.screenshot({ path: path.join(outDir, 'failure.png') }).catch(() => {});
    const diag = await page
      .evaluate(() => ({
        url: location.href,
        title: document.title,
        activeTag: document.activeElement?.tagName,
        visibleHome: [...document.querySelectorAll('.glass .home')].some((el) => el.getClientRects().length > 0),
        visibleDesk: [...document.querySelectorAll('.summit')].some((el) => el.getClientRects().length > 0),
        bodyPreview: (document.body.innerText || '').slice(0, 600),
      }))
      .catch(() => null);
    console.log(
      'SOAK30_FAILURE_DIAG',
      JSON.stringify({ elapsedSec: Math.round((Date.now() - t0) / 1000), samplesCount: samples.length, diag, error: String(err) }),
    );
    fs.writeFileSync(path.join(outDir, 'soak30-failure.json'), JSON.stringify({ diag, samples, error: String(err) }, null, 2));
    throw err;
  } finally {
    await context.close();
  }
});
