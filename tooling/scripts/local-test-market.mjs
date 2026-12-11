#!/usr/bin/env node
/**
 * LOCAL TEST MARKET — makes Trade look alive on the LOCAL test stack only.
 *
 *   pnpm local:market                start (background, safe to re-run); prints what it found
 *   pnpm local:market status         pid, ok / STALE / DOWN, and the age of its last log line
 *   pnpm local:market ensure          start it again only if it was started before and is not running now
 *   pnpm local:market stop           stop it, cancel its resting orders, and forget it (ensure then leaves it off)
 *                                    (pnpm local:market:stop is the same as stop)
 *   node tooling/scripts/local-test-market.mjs check
 *   node tooling/scripts/local-test-market.mjs move <symbol> <+/-pct%>
 *                                    shifts that market's TEST PRICE by the percent from the next cycle on (0% clears it),
 *                                    so a journey can push a price out of a bot's range; the running loop picks it up.
 *   node tooling/scripts/local-test-market.mjs unshift
 *                                    clears every market's shift and hold at once (the journeys put the price back between files).
 *   node tooling/scripts/local-test-market.mjs hold <symbol>
 *                                    leaves that market's quotes resting as they are, with no crossing, from the next cycle on,
 *                                    and returns once a cycle has passed it by, so a journey's own orders meet only each other.
 *   node tooling/scripts/local-test-market.mjs release <symbol>
 *                                    quotes that market again from its next cycle.
 *   node tooling/scripts/local-test-market.mjs still
 *                                    stops every walk and every test_taker crossing from the next cycle on: the maker keeps
 *                                    quoting the same ladder at the same TEST PRICE (a `move` still shifts it), so nothing on
 *                                    the books moves unless someone trades. Returns once a still cycle has started. The
 *                                    journeys ask for it before every file that has no `// Market: live` line.
 *   node tooling/scripts/local-test-market.mjs live
 *                                    walks and crosses again from the next cycle on, and returns once a live cycle has started.
 *   node tooling/scripts/local-test-market.mjs history [--bars 210] [--step-minutes 15] [--trades-per-bar 2]
 *                                    on a FRESH stack, with the market stopped: real TEST trades now, then moved into the
 *                                    past (fill times only) so charts have history. Skips any market that already traded.
 *                                    --markets journeys: only HISTORY_SYMBOLS, the markets journeys read the past of.
 *
 * What it does, every few seconds, for each published market it has a TEST PRICE for:
 *   1. moves a deterministic, seedable synthetic price (integer arithmetic, no float money);
 *   2. as the labelled test account `test_market_maker`, re-places (new first, then cancels the old) a ladder of
 *      post-only bids and asks around that price;
 *   3. now and then, a second labelled account `test_taker` crosses the best level with a
 *      small immediate-or-cancel order, so trades (and therefore candles) exist.
 *
 * Every order goes through the real front door (Edge /api/v1 -> svc-trade -> svc-matching),
 * and every balance is a real ledger entry: funding reuses `local:fund` (svc-ledger deposit
 * recipe, rail ref LOCAL-TEST-...). Nothing here writes a balance, a fill or a price into any
 * database. Prices are TEST PRICES: invented starting points, not a market feed. `history` also asks
 * svc-trade's signed LOCAL TEST route to move its own TEST tape fills into the past; it moves times, nothing else.
 *
 * Containment (failure it prevents: quoting or funding against a real environment): refuses
 * unless the local test stack's state directory and LOCAL-TEST-STACK.json marker exist and
 * every target URL is http://127.0.0.1:<a port the marker lists>.
 *
 * Preflight: three gates in the current services stop any order on a fresh local stack (see
 * docs/LOCAL-TEST-STACK.md, "Living test market"). This script reads them with GET requests
 * and refuses, naming each one, instead of spamming failing orders.
 *
 * Docs: docs/LOCAL-TEST-STACK.md
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  localStackState,
  assertActiveLocalStack,
  processRecordMatches,
  readKernelStart,
  readProcessIdentity,
  readLatestEmailConfirmToken,
  stackCustodyOff,
} from './local-test-state.mjs';
import { LOCAL_TEST_DEVICE_KEY } from './local-test-device.mjs';
import { MAKER_RECORD, slotEnv, stackRecords, stackUrl, writeStackRecord } from './local-test-facts.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(SCRIPT), '..', '..');
const STACK_SCRIPT = path.join(path.dirname(SCRIPT), 'local-test-stack.mjs');
const MARKER_KIND = 'intafaced-local-test-stack';
const LOCAL_HOST = '127.0.0.1';
const DEFAULT_EDGE = stackUrl('edge');
const DEFAULT_CUSTOMER_ORIGIN = stackUrl('customer');
const LABEL = 'LOCAL TEST MARKET — TEST PRICES, not a market feed, not real money';

export class GuardError extends Error {}

export function stackPaths(home = os.homedir()) {
  const stateDir = localStackState(home);
  return {
    stateDir,
    marker: path.join(stateDir, 'LOCAL-TEST-STACK.json'),
    secrets: path.join(stateDir, 'secrets.json'),
    accounts: path.join(stateDir, 'market-accounts.json'),
    runDir: path.join(stateDir, 'run'),
    walkFile: path.join(stateDir, 'run', 'market-walk.json'),
    shiftFile: path.join(stateDir, 'run', 'market-shift.json'),
    holdFile: path.join(stateDir, 'run', 'market-hold.json'),
    heldFile: path.join(stateDir, 'run', 'market-held.json'),
    stillFile: path.join(stateDir, 'run', 'market-still.json'),
    cycleFile: path.join(stateDir, 'run', 'market-cycle.json'),
    log: path.join(stateDir, 'logs', 'market.log'),
  };
}

export function assertLocalTarget({ home = os.homedir(), urls = [DEFAULT_EDGE] } = {}) {
  const p = stackPaths(home);
  if (!fs.existsSync(p.stateDir))
    throw new GuardError(`refusing: state directory ${p.stateDir} not found. Start the stack first (pnpm local:stack).`);
  if (!fs.existsSync(p.marker)) throw new GuardError(`refusing: marker ${p.marker} not found. Start the stack first (pnpm local:stack).`);
  let marker;
  try {
    marker = JSON.parse(fs.readFileSync(p.marker, 'utf8'));
  } catch {
    throw new GuardError('refusing: marker file is unreadable');
  }
  if (marker?.kind !== MARKER_KIND) throw new GuardError('refusing: marker file is not a local test stack marker');
  const ports = new Set(Object.values(marker.ports ?? {}).map(String));
  for (const raw of urls) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new GuardError(`refusing: "${raw}" is not a URL`);
    }
    if (u.protocol !== 'http:' || u.hostname !== LOCAL_HOST) throw new GuardError(`refusing: ${raw} is not http://${LOCAL_HOST}`);
    if (!ports.has(u.port)) throw new GuardError(`refusing: port ${u.port || '(default)'} of ${raw} is not a port of the local test stack`);
  }
  return { paths: p, marker };
}

const SCALE_DIGITS = 8;
const ONE = 10n ** BigInt(SCALE_DIGITS);

export function toScaled(text) {
  if (typeof text !== 'string' || !/^\d+(\.\d+)?$/.test(text)) throw new Error(`not a plain decimal string: ${String(text)}`);
  const [whole, frac = ''] = text.split('.');
  if (frac.length > SCALE_DIGITS) throw new Error(`more than ${SCALE_DIGITS} decimal places: ${text}`);
  return BigInt(whole) * ONE + BigInt(frac.padEnd(SCALE_DIGITS, '0'));
}
export function toScaledFloor(text) {
  if (typeof text !== 'string' || !/^\d+(\.\d+)?$/.test(text)) throw new Error(`not a plain decimal string: ${String(text)}`);
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * ONE + BigInt(frac.slice(0, SCALE_DIGITS).padEnd(SCALE_DIGITS, '0'));
}
export function fromScaled(value) {
  const whole = value / ONE;
  const frac = (value % ONE).toString().padStart(SCALE_DIGITS, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
const floorTo = (v, step) => (v / step) * step;
const ceilTo = (v, step) => ((v + step - 1n) / step) * step;

function rngFor(seed, symbol) {
  let a = crypto.createHash('sha256').update(`${seed}:${symbol}`).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createPriceWalk({ seed, symbol, startScaled, tickScaled, maxStepBps = 12n, bandBps = 2000n }) {
  const rand = rngFor(String(seed), symbol);
  let price = floorTo(startScaled, tickScaled);
  let steps = 0;
  const lo = floorTo((startScaled * (10000n - bandBps)) / 10000n, tickScaled);
  const hi = ceilTo((startScaled * (10000n + bandBps)) / 10000n, tickScaled);
  return {
    get steps() {
      return steps;
    },
    current: () => price,
    next() {
      const span = Number(maxStepBps) * 2 + 1;
      const move = BigInt(Math.floor(rand() * span)) - maxStepBps;
      const pullBps = ((price - startScaled) * 10000n) / startScaled / 40n;
      let bps = move - pullBps;
      if (bps === 0n) bps = rand() < 0.5 ? 1n : -1n;
      let next = floorTo(price + (price * bps) / 10000n, tickScaled);
      if (next === price) next = bps > 0n ? price + tickScaled : price - tickScaled;
      price = next < lo ? lo : next > hi ? hi : next;
      steps += 1;
      return price;
    },
    advance(n) {
      for (let i = 0; i < n; i += 1) this.next();
      return price;
    },
  };
}

export function buildLadder({ mid, tick, lot, minAmount, minCost, levels, halfSpreadBps, stepBps, levelNotional }) {
  const out = [];
  for (let i = 0; i < levels; i += 1) {
    const offset = halfSpreadBps + BigInt(i) * stepBps;
    for (const side of ['buy', 'sell']) {
      let price = side === 'buy' ? floorTo((mid * (10000n - offset)) / 10000n, tick) : ceilTo((mid * (10000n + offset)) / 10000n, tick);
      if (price <= 0n) price = tick;
      let amount = floorTo((levelNotional * BigInt(i + 1) * ONE) / price, lot);
      if (amount < minAmount) amount = ceilTo(minAmount, lot);
      if ((price * amount) / ONE < minCost) amount = ceilTo((minCost * 12n * ONE) / (10n * price), lot);
      out.push({ side, level: i, price: fromScaled(price), amount: fromScaled(amount) });
    }
  }
  return out;
}

export function bandEdgeQuote(quote, band, { tick, lot }) {
  const named = quote.side === 'buy' ? band?.high : band?.low;
  if (typeof named !== 'string' || !/^\d+(\.\d+)?$/.test(named)) return null;
  const price = toScaled(quote.price);
  const edge = quote.side === 'buy' ? floorTo(toScaledFloor(named), tick) : ceilTo(toScaledFloor(named), tick);
  if (edge <= 0n || (quote.side === 'buy' ? edge >= price : edge <= price)) return null;
  const amount = quote.side === 'buy' ? ceilTo((price * toScaled(quote.amount)) / edge, lot) : toScaled(quote.amount);
  return { ...quote, price: fromScaled(edge), amount: fromScaled(amount) };
}

export function crossingQuote(ladder, resting, side, book, level = 0) {
  const want = side === 'buy' ? 'sell' : 'buy';
  const top = ladder.find((q) => q.level === level && q.side === want);
  if (!top) return null;
  const same = (x, y) => {
    try {
      return toScaled(String(x)) === toScaled(String(y));
    } catch {
      return false;
    }
  };
  if (!resting.some((q) => q.side === want && q.level === level && same(q.price, top.price) && same(q.amount, top.amount))) return null;
  const first = (want === 'buy' ? book?.bids : book?.asks)?.[0];
  if (!Array.isArray(first) || !same(first[0], top.price) || !same(first[1], top.amount)) return null;
  return top;
}

async function bandOf(client, m, side, price, amount) {
  const r = await client
    .http('POST', '/api/v1/orders/preview', { symbol: m.symbol, type: 'limit', side, amount, price, timeInForce: 'GTC', postOnly: true })
    .catch((err) => {
      if (stackNotActive(err)) throw err;
      return null;
    });
  const refusal = (r?.status === 200 && Array.isArray(r.json?.refusals) ? r.json.refusals : []).find((x) => x?.code === 'trade.price_band');
  return refusal?.data ?? null;
}

export const TEST_PRICES = {
  'BTC/USDT': { start: '65000', notional: '3000' },
  'BTC/USDC': { start: '65000', notional: '3000' },
  'ETH/USDT': { start: '2600', notional: '2000' },
  'ETH/USDC': { start: '2600', notional: '2000' },
  'IFC/USDT': { start: '1', notional: '500' },
  'ETH/BTC': { start: '0.04', notional: '0.05' },
  'BTC/USDT:USDT': { start: '65000', notional: '3000', follows: 'BTC/USDT', cross: false },
  'XAU/USD': { start: '2650', notional: '3000' },
  'XAG/USD': { start: '31', notional: '1500' },
  'WTI/USD': { start: '72', notional: '1500' },
  'BRENT/USD': { start: '76', notional: '1500' },
  'NATGAS/USD': { start: '2.8', notional: '1500' },
};
export function quoteOrder(markets, prices = TEST_PRICES) {
  const inRun = new Set(markets.map((m) => m.symbol));
  const followsIn = (m) => {
    const follows = prices[m.symbol]?.follows;
    return follows && follows !== m.symbol && inRun.has(follows) ? follows : null;
  };
  const out = [];
  const placed = new Set();
  const visit = (m, leader) => {
    out.push({ market: m, leader });
    placed.add(m.symbol);
    for (const f of markets) if (!placed.has(f.symbol) && followsIn(f) === m.symbol) visit(f, m.symbol);
  };
  for (const m of markets) if (!placed.has(m.symbol) && !followsIn(m)) visit(m, null);
  for (const m of markets) if (!placed.has(m.symbol)) visit(m, null);
  return out;
}

export function parseShift(text) {
  const match = /^([+-]?)(\d{1,3})(?:\.(\d{1,2}))?%$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const bps = (BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))) * (match[1] === '-' ? -1n : 1n);
  return bps < -5000n || bps > 10000n ? null : bps;
}

export function shiftedMid(mid, bps, tick) {
  if (!bps) return mid;
  const moved = (mid * (10000n + bps)) / 10000n;
  return tick > 0n ? (moved / tick) * tick : moved;
}

function readShifts(p) {
  try {
    const raw = JSON.parse(fs.readFileSync(p.shiftFile, 'utf8'));
    return new Map(Object.entries(raw ?? {}).map(([k, v]) => [k, BigInt(v)]));
  } catch {
    return new Map();
  }
}

function readHolds(p) {
  try {
    const raw = JSON.parse(fs.readFileSync(p.holdFile, 'utf8'));
    return new Map(Object.entries(raw ?? {}).filter(([, v]) => Number.isFinite(v)));
  } catch {
    return new Map();
  }
}

function readHeld(p) {
  try {
    return JSON.parse(fs.readFileSync(p.heldFile, 'utf8')) ?? {};
  } catch {
    return {};
  }
}

export function quotesThisCycle(symbol, holds, now = Date.now()) {
  const askedAt = holds.get(symbol);
  return askedAt === undefined || now - askedAt > HOLD_MAX_MS;
}

export const HOLD_MAX_MS = 150_000;

/**
 * The maker's newest whole cycle, as data a journey waits on (exported for tests): `{ pid, runId, cycle, startedAt,
 * endedAt, markets }`, where each market is `{ held: true }` or `{ held: false, resting, ladder, shiftBps }` (`shiftBps`
 * is null for a market that follows another's book). Written whole (a temporary file renamed over it), only after a
 * cycle has gone through every market; a cycle the stack's guard stops part-way writes none. The log lines stay as they
 * are. Failure it prevents: waits that read the log's wording (`unquotedMarkets`, `shiftQuoted`) returned before the
 * book was what they waited for. The world restore saw every market quoted earlier in the run and went on at once after
 * its `unshift`, so the next file could read a book still shifted or held until the next cycle.
 */
export function writeCycleRecord(p, record) {
  fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
  const tmp = `${p.cycleFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
  fs.renameSync(tmp, p.cycleFile);
}

export const STILL_MAX_MS = 3_600_000;

export function stillThisCycle(asked, now = Date.now()) {
  return Number.isFinite(asked?.askedAt) && now - asked.askedAt <= STILL_MAX_MS;
}

function readStill(p) {
  try {
    return JSON.parse(fs.readFileSync(p.stillFile, 'utf8')) ?? null;
  } catch {
    return null;
  }
}

export function walkedMid(walk, { still, shift, tick }) {
  return shiftedMid(still ? walk.current() : walk.next(), shift, tick);
}

export function takerCrosses({ still, cross, rested, cycle, symbol, nowMs = Date.now(), lastCrossMs }) {
  return !still && cross !== false && rested > 0 && (crossesOn(cycle, symbol) || missedMinute(lastCrossMs, nowMs));
}

export function missedMinute(lastCrossMs, nowMs = Date.now()) {
  return Number.isFinite(lastCrossMs) && Math.floor(nowMs / 60_000) > Math.floor(lastCrossMs / 60_000);
}

export function stillTaken(cycle, { still, askedAt, pid }) {
  return Boolean(cycle && cycle.pid === pid && cycle.startedAt > askedAt && Boolean(cycle.still) === still);
}

export function holdTaken(held, symbol, askedAt) {
  return Number.isFinite(held?.[symbol]) && held[symbol] > askedAt;
}

export function bookMid(book) {
  const bid = book?.bids?.[0]?.[0];
  const ask = book?.asks?.[0]?.[0];
  if (typeof bid !== 'string' || typeof ask !== 'string') return null;
  try {
    return (toScaled(bid) + toScaled(ask)) / 2n;
  } catch {
    return null;
  }
}

export const DEFAULT_SYMBOLS = ['BTC/USDT', 'BTC/USDC', 'ETH/USDT', 'ETH/USDC', 'IFC/USDT', 'ETH/BTC', 'BTC/USDT:USDT'];
export const HISTORY_SYMBOLS = Object.freeze(['BTC/USDT', 'BTC/USDC', 'ETH/USDT', 'IFC/USDT']);
const FUND_TO = {
  USDT: '1000000',
  USDC: '1000000',
  USD: '1000000',
  BTC: '20',
  ETH: '300',
  IFC: '2000000',
  XAU: '100',
  XAG: '5000',
  WTI: '5000',
  BRENT: '5000',
  NATGAS: '100000',
};

let LOG_FILE = null;
let ECHO = true;
const nowIso = () => new Date().toISOString();
function log(line) {
  const text = `${nowIso()} [TEST MARKET] ${line}`;
  if (ECHO) process.stdout.write(`${text}\n`);
  if (LOG_FILE) {
    try {
      fs.appendFileSync(LOG_FILE, `${text}\n`, { mode: 0o600 });
    } catch {
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const STOP_CAP_MS = 90_000;

export async function waitForExit(alive, { cap = STOP_CAP_MS, poll = 500, pause = sleep, now = Date.now } = {}) {
  const until = now() + cap;
  while (alive()) {
    if (now() >= until) return false;
    await pause(poll);
  }
  return true;
}

function die(msg, code = 1) {
  process.stderr.write(`\nlocal-test-market: ${msg}\n`);
  if (LOG_FILE) {
    EXIT.reason ??= msg;
    log(`exiting: ${msg}`);
  }
  process.exit(code);
}

export const STOP = { requested: false };
const EXIT = { reason: null };

export function installExitLogging(logFile, { echo = false } = {}) {
  LOG_FILE = logFile;
  ECHO = echo;
  fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'])
    process.on(sig, () => {
      EXIT.reason ??= `received ${sig}`;
      STOP.requested = true;
      log(`received ${sig}; stopping`);
    });
  process.on('uncaughtException', (err) => {
    EXIT.reason = `uncaught exception: ${err?.stack ?? err}`;
    log(`FATAL ${EXIT.reason}`);
    process.exit(70);
  });
  process.on('unhandledRejection', (err) => {
    EXIT.reason = `unhandled rejection: ${err?.stack ?? err}`;
    log(`FATAL ${EXIT.reason}`);
    process.exit(71);
  });
  process.on('exit', (code) => {
    log(`EXIT pid ${process.pid} code ${code}: ${EXIT.reason ?? (code === 0 ? 'normal stop' : 'no reason recorded')}`);
  });
}

class EdgeClient {
  constructor(edge, account) {
    this.edge = edge;
    this.account = account;
    this.token = null;
    this.tokenAt = 0;
    this.onReply = null;
  }
  async http(method, route, body, { auth = true } = {}) {
    if (method !== 'GET') assertActiveLocalStack();
    if (auth && (!this.token || Date.now() - this.tokenAt > 8 * 60_000)) await this.login();
    const headers = { origin: DEFAULT_CUSTOMER_ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}) };
    if (auth) headers.authorization = `Bearer ${this.token}`;
    const res = await fetch(`${this.edge}${route}`, {
      redirect: 'error',
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
    }
    if (res.status === 401 && auth) this.token = null;
    this.onReply?.(res.headers);
    return { status: res.status, json, text };
  }
  async login() {
    const res = await this.http(
      'POST',
      '/api/identity/trpc/auth.login',
      { identifier: this.account.email, password: this.account.password, deviceKey: LOCAL_TEST_DEVICE_KEY },
      { auth: false },
    );
    const data = res.json?.result?.data;
    if (!data?.accessToken) throw new Error(`login refused for ${this.account.handle} (${res.status})`);
    this.token = data.accessToken;
    this.tokenAt = Date.now();
    this.account.userId = data.userId;
  }
  async ensureAccount() {
    const login = await this.http(
      'POST',
      '/api/identity/trpc/auth.login',
      { identifier: this.account.email, password: this.account.password, deviceKey: LOCAL_TEST_DEVICE_KEY },
      { auth: false },
    );
    if (login.json?.result?.data?.accessToken) {
      this.token = login.json.result.data.accessToken;
      this.tokenAt = Date.now();
      this.account.userId = login.json.result.data.userId;
      return 'existing';
    }
    const reg = await this.http(
      'POST',
      '/api/identity/trpc/auth.register',
      { handle: this.account.handle, email: this.account.email, password: this.account.password, deviceKey: LOCAL_TEST_DEVICE_KEY },
      { auth: false },
    );
    const data = reg.json?.result?.data;
    if (!data?.accessToken) throw new Error(`could not register ${this.account.handle} (${reg.status}): ${reg.text.slice(0, 200)}`);
    this.token = data.accessToken;
    this.tokenAt = Date.now();
    this.account.userId = data.userId;
    return 'created';
  }
  async proveEmail(outboxPath, waitMs = 10_000) {
    const me = await this.http('GET', '/api/identity/trpc/me');
    if (me.json?.result?.data?.emailVerified === true) return 'already proved';
    const readToken = () => {
      try {
        return readLatestEmailConfirmToken(fs.readFileSync(outboxPath, 'utf8'), this.account.email);
      } catch {
        return null;
      }
    };
    const before = readToken();
    const asked = await this.http('POST', '/api/identity/trpc/auth.requestEmailConfirmation', {});
    if (asked.status !== 200)
      throw new Error(`email proof request refused for ${this.account.handle} (${asked.status}): ${asked.text.slice(0, 200)}`);
    const until = Date.now() + waitMs;
    let token = readToken();
    while (!token || token === before) {
      if (Date.now() >= until) throw new Error(`no LOCAL-TEST confirm link reached ${this.account.email} in ${outboxPath}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
      token = readToken();
    }
    const confirmed = await this.http('POST', '/api/identity/trpc/auth.confirmEmail', { token }, { auth: false });
    if (confirmed.status !== 200)
      throw new Error(`email confirm refused for ${this.account.handle} (${confirmed.status}): ${confirmed.text.slice(0, 200)}`);
    return 'proved';
  }
}

function loadAccounts(p) {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(p.accounts, 'utf8'));
  } catch {
  }
  const make = (key, handle) => {
    const email = `${handle.replace(/_/g, '-')}@local-test.invalid`;
    const have = file[key];
    return have?.password ? have : { handle, email, password: crypto.randomBytes(18).toString('base64url'), userId: null };
  };
  const accounts = { maker: make('maker', 'test_market_maker'), taker: make('taker', 'test_taker') };
  save(p, accounts);
  return accounts;
}
function save(p, accounts) {
  fs.mkdirSync(path.dirname(p.accounts), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    p.accounts,
    JSON.stringify({ kind: 'intafaced-local-test-market-accounts', label: 'LOCAL TEST accounts, not real people', ...accounts }, null, 2),
    { mode: 0o600 },
  );
  fs.chmodSync(p.accounts, 0o600);
}

async function preflight(maker, symbols) {
  const blockers = [];
  const edgeHealth = await fetch(`${maker.edge.replace(/\/+$/, '')}/health`, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!edgeHealth) blockers.push('edge is not answering on its local port. Run: pnpm local:stack');
  const marker = JSON.parse(fs.readFileSync(stackPaths().marker, 'utf8'));
  const matchingUrl = `http://${LOCAL_HOST}:${marker.ports.matching}`;
  const mh = await fetch(`${matchingUrl}/health`, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
    .then((r) => r.json())
    .catch(() => null);
  if (!mh) blockers.push('matching /health is not answering');
  else if (typeof (mh.venueHalted ?? mh.halted) !== 'boolean')
    blockers.push(
      'GATE 1: matching /health has no halted/venueHalted flag, so Edge answers every new order with 503 edge.venue_halt_unavailable (services/svc-edge/src/matching-venue-halt.ts:51, services/svc-matching/src/index.ts:115)',
    );
  const reasons = new Map();
  for (const symbol of symbols) {
    const res = await maker.http('GET', `/api/v1/account/market-lifecycle/${encodeURIComponent(symbol)}`);
    const snap = res.json;
    const ok = snap?.allowedActions?.includes?.('PLACE_POST_ONLY');
    if (!ok)
      reasons.set(snap?.reasonCode ?? `http_${res.status}`, (reasons.get(snap?.reasonCode ?? `http_${res.status}`) ?? []).concat(symbol));
  }
  for (const [reason, syms] of reasons) {
    if (reason === 'trade.lifecycle_authority_unavailable')
      blockers.push(
        `GATE 2: no market-lifecycle publication exists for ${syms.join(', ')} (reason ${reason}); trade refuses every order (services/svc-trade/src/spot/trade-service.ts:757, services/svc-trade/src/market-lifecycle.ts:445). Publication is owner/legal approval evidence; this script does not invent it.`,
      );
    else if (reason === 'trade.matching_market_missing')
      blockers.push(
        `GATE 3: matching holds no book for ${syms.join(', ')} yet, and trade will not admit the first order until it does (services/svc-trade/src/market-lifecycle.ts:476-486; a book is only created by a submit, services/svc-matching/src/engine/engine.ts:254)`,
      );
    else blockers.push(`market lifecycle refuses PLACE_POST_ONLY for ${syms.join(', ')}: ${reason}`);
  }
  return blockers;
}

export const crossingSide = (n) => (n % 2 === 1 ? 'buy' : 'sell');
export const crossingLegs = (n) => [
  { k: n, level: 0 },
  { k: n + 1, level: 0 },
  { k: n, level: 1 },
];

export const STACK_INACTIVE_LIMIT_MS = 5 * 60_000;

export function stackNotActive(err) {
  return String(err?.message ?? '').startsWith('refusing: selected local stack is not active (');
}

export function placingOrder(ladder, standing) {
  if (!Array.isArray(standing) || standing.length === 0) return ladder;
  const prices = (side) => standing.filter((q) => q?.side === side).map((q) => toScaled(String(q.price)));
  const oldBids = prices('buy');
  const oldAsks = prices('sell');
  const meets = (q) => {
    const price = toScaled(q.price);
    return q.side === 'buy' ? oldAsks.some((a) => price >= a) : oldBids.some((b) => price <= b);
  };
  return [...ladder.filter((q) => !meets(q)), ...ladder.filter((q) => meets(q))];
}

export function quotesInTheWay(rows, ladder) {
  const bids = ladder.filter((q) => q.side === 'buy').map((q) => toScaled(q.price));
  const asks = ladder.filter((q) => q.side === 'sell').map((q) => toScaled(q.price));
  const bestBid = bids.length ? bids.reduce((a, b) => (b > a ? b : a)) : null;
  const bestAsk = asks.length ? asks.reduce((a, b) => (b < a ? b : a)) : null;
  return rows
    .filter((o) => {
      if (typeof o?.price !== 'string' && typeof o?.price !== 'number') return false;
      const price = toScaled(String(o.price));
      return (o.side === 'sell' && bestBid !== null && price <= bestBid) || (o.side === 'buy' && bestAsk !== null && price >= bestAsk);
    })
    .map((o) => o.id);
}

export function crossesOn(cycle, symbol) {
  if (cycle % 3 !== 1) return false;
  return (Math.floor(cycle / 3) + symbol.length) % 2 === 0;
}

function fundThroughStack(userId, asset, amount, ref) {
  return spawnSync(process.execPath, [STACK_SCRIPT, 'fund', userId, asset, amount, '--ref', ref], { encoding: 'utf8' });
}

export async function ensureFunds(client, who, assets, divisor, { fund = fundThroughStack } = {}) {
  if (STOP.requested) return;
  const bal = await client.http('GET', '/api/v1/account/balance');
  const have = bal.json?.balances ?? {};
  for (const asset of assets) {
    if (STOP.requested) {
      log(`stop requested: ${who} funding ends before ${asset}`);
      return;
    }
    const target = toScaled(FUND_TO[asset] ?? '0') / BigInt(divisor);
    if (target === 0n) continue;
    const free = toScaledFloor(have[asset]?.free ?? '0');
    if (free * 2n >= target) continue;
    const ref = `MM-${who}-${asset}-${nowIso().slice(0, 13).replace(/[-:T]/g, '')}`;
    const r = fund(client.account.userId, asset, fromScaled(target), ref);
    if (r.status !== 0) throw new Error(`local:fund ${asset} failed: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
    const after = await client.http('GET', '/api/v1/account/balance');
    const nowFree = toScaledFloor(after.json?.balances?.[asset]?.free ?? '0');
    if (nowFree > free)
      log(`funded ${who} ${fromScaled(target)} ${asset} through the real ledger (TEST FUNDS, rail ref LOCAL-TEST-${ref})`);
    else log(`top-up for ${who} ${asset} already booked this hour (rail ref LOCAL-TEST-${ref}); nothing new credited`);
  }
}

export const DEFAULT_INTERVAL_SECONDS = 8;
export const MARKET_INTERVAL_ENV = 'LOCAL_STACK_MARKET_INTERVAL';

export function startArgs(rest, env = process.env) {
  const seconds = env[MARKET_INTERVAL_ENV];
  return seconds && !rest.includes('--interval') ? [...rest, '--interval', seconds] : rest;
}

export function staleAfterMs(args = []) {
  const i = args.indexOf('--interval');
  const seconds = i >= 0 ? Number(args[i + 1]) : DEFAULT_INTERVAL_SECONDS;
  return STALE_AFTER_MS + 1000 * Math.max(0, (Number.isFinite(seconds) ? seconds : DEFAULT_INTERVAL_SECONDS) - DEFAULT_INTERVAL_SECONDS);
}

function parseArgs(argv) {
  const opts = {
    seed: '1013',
    seconds: process.env[MARKET_INTERVAL_ENV] ? Number(process.env[MARKET_INTERVAL_ENV]) : DEFAULT_INTERVAL_SECONDS,
    levels: 3,
    symbols: null,
    foreground: false,
    edge: DEFAULT_EDGE,
    bars: 210,
    stepMinutes: 15,
    perBar: 2,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--seed') opts.seed = argv[++i];
    else if (a === '--interval') opts.seconds = Number(argv[++i]);
    else if (a === '--levels') opts.levels = Number(argv[++i]);
    else if (a === '--markets')
      opts.symbols = argv[++i] === 'all' ? Object.keys(TEST_PRICES) : argv[i] === 'journeys' ? [...HISTORY_SYMBOLS] : argv[i].split(',');
    else if (a === '--edge-url') opts.edge = argv[++i];
    else if (a === '--foreground') opts.foreground = true;
    else if (a === '--bars') opts.bars = Number(argv[++i]);
    else if (a === '--step-minutes') opts.stepMinutes = Number(argv[++i]);
    else if (a === '--trades-per-bar') opts.perBar = Number(argv[++i]);
    else if (!a.startsWith('--'))
      die(
        `unexpected argument "${a}". Commands: start | stop | status | ensure | check | history | move | unshift | hold | release | still | live (for example: pnpm local:market ${a})`,
        2,
      );
  }
  if (!Number.isInteger(opts.seconds) || opts.seconds < 2)
    die(`--interval (or ${MARKET_INTERVAL_ENV}) must be a whole number of seconds, at least 2`, 2);
  if (!Number.isInteger(opts.levels) || opts.levels < 1 || opts.levels > 10) die('--levels must be 1..10', 2);
  if (!Number.isInteger(opts.bars) || opts.bars < 1 || opts.bars > 2000) die('--bars must be 1..2000', 2);
  if (!Number.isInteger(opts.stepMinutes) || opts.stepMinutes < 1 || opts.stepMinutes > 1440) die('--step-minutes must be 1..1440', 2);
  if (![1, 2, 3, 4, 5, 6].includes(opts.perBar)) die('--trades-per-bar must be 1..6', 2);
  if (opts.bars * opts.perBar > 5000) die('--bars times --trades-per-bar must be at most 5000', 2);
  if ((opts.bars + 1) * opts.stepMinutes > 31 * 24 * 60) die('--bars plus one, times --step-minutes, must stay within 31 days', 2);
  return opts;
}

async function discoverMarkets(edge, wanted) {
  const res = await edge.http('GET', '/api/v1/markets?limit=500', null, { auth: false });
  if (!Array.isArray(res.json)) throw new Error(`could not list markets (${res.status})`);
  return res.json
    .filter(
      (m) =>
        m.active &&
        m.orderable &&
        (m.spot || (m.swap && m.test === true)) &&
        !m.paper &&
        TEST_PRICES[m.symbol] &&
        wanted.includes(m.symbol),
    )
    .map((m) => ({
      id: m.id,
      symbol: m.symbol,
      swap: m.swap === true,
      base: m.base,
      quote: m.quote,
      tick: toScaled(m.precision.price),
      lot: toScaled(m.precision.amount),
      minAmount: toScaled(m.limits.amount.min ?? m.precision.amount),
      minCost: toScaled(m.limits.cost.min ?? '0'),
    }));
}

async function runLoop(opts, home) {
  const { paths: p } = assertLocalTarget({ home, urls: [opts.edge] });
  installExitLogging(p.log, { echo: ECHO });
  assertActiveLocalStack({ stateDir: p.stateDir });
  const accounts = loadAccounts(p);
  const maker = new EdgeClient(opts.edge, accounts.maker);
  const taker = new EdgeClient(opts.edge, accounts.taker);
  log(`${LABEL}. seed=${opts.seed}, requote every ${opts.seconds}s`);
  log(`maker ${await maker.ensureAccount()} (${accounts.maker.handle}); taker ${await taker.ensureAccount()} (${accounts.taker.handle})`);
  save(p, accounts);
  const outbox = path.join(p.stateDir, 'email-outbox.log');
  log(`maker email ${await maker.proveEmail(outbox)}; taker email ${await taker.proveEmail(outbox)}`);

  const wanted = opts.symbols ?? DEFAULT_SYMBOLS;
  const markets = await discoverMarkets(maker, wanted);
  if (markets.length === 0) die(`none of ${wanted.join(', ')} is an active, orderable spot market on this stack`);
  const blockers = await preflight(
    maker,
    markets.map((m) => m.symbol),
  );
  if (blockers.length) {
    EXIT.reason = 'preflight refused (services refuse orders on this stack)';
    log('NOT QUOTING. The services refuse orders on this stack for these reasons:');
    for (const b of blockers) log(`  - ${b}`);
    return 3;
  }
  const assets = [...new Set(markets.flatMap((m) => [m.base, m.quote]))];
  await ensureFunds(maker, 'maker', assets, 1);
  await ensureFunds(taker, 'taker', assets, 10);
  if (markets.some((m) => m.swap)) await prepareFuturesMaker(maker);
  const acceptedTiers = new Map();
  const acceptedTier = async (m) => {
    if (!acceptedTiers.has(m.symbol)) {
      const top = await topMarginTier(maker, m);
      if (top > 0) acceptedTiers.set(m.symbol, top);
    }
    return acceptedTiers.get(m.symbol);
  };

  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(p.walkFile, 'utf8'));
  } catch {
  }
  const walks = new Map();
  for (const m of markets) {
    const cfg = TEST_PRICES[m.symbol];
    const walk = createPriceWalk({
      seed: opts.seed,
      symbol: cfg.follows ?? m.symbol,
      startScaled: toScaled(cfg.start),
      tickScaled: m.tick,
    });
    const from = cfg.follows ? saved.steps?.[cfg.follows] : saved.steps?.[m.symbol];
    if (saved.seed === opts.seed && from) walk.advance(from);
    walks.set(m.symbol, walk);
  }
  const order = quoteOrder(markets);
  for (const { market: m, leader } of order) {
    const cfg = TEST_PRICES[m.symbol];
    const walk = walks.get(m.symbol);
    log(
      leader
        ? `${m.symbol}: quoted around the ${leader} book's mid each cycle`
        : `${m.symbol}: TEST PRICE reference ${cfg.start} ${m.quote}, walking from step ${walk.steps} at ${fromScaled(walk.current())}`,
    );
  }

  const runId = crypto.randomBytes(3).toString('hex');
  let counter = 0;
  let cycle = 0;
  const crossings = new Map();
  const crossedAt = new Map();
  const quoted = new Map();
  const standingQuotes = new Map();
  const quotedShift = new Map();
  const place = (client, m, side, price, amount, tif) =>
    m.swap
      ? acceptedTier(m).then((tier) => placeFutures(client, m, side, price, amount, `LTEST-${runId}-${(counter += 1)}`, tier))
      : client.http('POST', '/api/v1/orders', {
          symbol: m.symbol,
          type: 'limit',
          side,
          amount,
          price,
          ...(tif === 'IOC'
            ? { timeInForce: 'IOC' }
            : tif === 'GTC-TAKE'
              ? { timeInForce: 'GTC' }
              : { timeInForce: 'GTC', postOnly: true }),
          clientOrderId: `LTEST-${runId}-${(counter += 1)}`,
        });

  let inactiveSince = null;
  while (!STOP.requested) {
    cycle += 1;
    const mids = new Map();
    const readAt = Date.now();
    const shifts = readShifts(p);
    const asked = readHolds(p);
    const cycleAt = Date.now();
    const holds = new Map([...asked].filter(([k]) => !quotesThisCycle(k, asked, cycleAt)));
    const stillCycle = stillThisCycle(readStill(p), cycleAt);
    const done = {};
    if (holds.size > 0) {
      const startedAt = Date.now();
      fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(p.heldFile, JSON.stringify(Object.fromEntries([...holds.keys()].map((k) => [k, startedAt]))), { mode: 0o600 });
    }
    let current = null;
    try {
      for (const { market: m, leader } of order) {
        if (!quotesThisCycle(m.symbol, holds, cycleAt)) {
          log(`${m.symbol} held: its quotes rest as they are, no crossing this cycle`);
          done[m.symbol] = { held: true };
          continue;
        }
        current = m.symbol;
        let mid;
        if (leader) {
          const book = await maker
            .http('GET', `/api/v1/orderbook/${encodeURIComponent(leader)}?limit=1`, null, { auth: false })
            .catch(() => null);
          mid = (book?.status === 200 ? bookMid(book.json) : null) ?? mids.get(leader) ?? walks.get(m.symbol).next();
        } else {
          mid = walkedMid(walks.get(m.symbol), { still: stillCycle, shift: shifts.get(m.symbol), tick: m.tick });
        }
        mids.set(m.symbol, mid);
        const cfg = TEST_PRICES[m.symbol];
        const ladder = buildLadder({
          mid,
          tick: m.tick,
          lot: m.lot,
          minAmount: m.minAmount,
          minCost: m.minCost,
          levels: opts.levels,
          halfSpreadBps: 6n,
          stepBps: 9n,
          levelNotional: toScaled(cfg.notional),
        });
        let previous = quoted.get(m.symbol);
        if (!previous && m.swap) {
          previous = (await openFuturesQuoteIds(maker, m)) ?? undefined;
        } else if (!previous) {
          const open = await maker.http('GET', `/api/v1/orders/open?symbol=${encodeURIComponent(m.symbol)}&limit=100`);
          const rows = Array.isArray(open.json) ? open.json : null;
          if (open.status === 200 && rows && rows.length < 100) {
            const meet = new Set(quotesInTheWay(rows, ladder));
            previous = rows.filter((o) => !meet.has(o.id)).map((o) => o.id);
            for (const id of meet) {
              const r = await maker.http('DELETE', `/api/v1/orders/${encodeURIComponent(id)}?symbol=${encodeURIComponent(m.symbol)}`);
              if (r.status >= 300 && r.status !== 404 && r.status !== 409) previous.push(id);
            }
          } else await maker.http('DELETE', `/api/v1/orders?symbol=${encodeURIComponent(m.symbol)}`);
        }
        const shift = leader ? undefined : (shifts.get(m.symbol) ?? 0n);
        const jump = shift !== undefined && quotedShift.has(m.symbol) && quotedShift.get(m.symbol) !== shift;
        if (jump && previous?.length) {
          const left = [];
          for (const id of previous) {
            const r = m.swap
              ? await maker.http('DELETE', `/api/v1/futures/orders/${encodeURIComponent(id)}`)
              : await maker.http('DELETE', `/api/v1/orders/${encodeURIComponent(id)}?symbol=${encodeURIComponent(m.symbol)}`);
            if (r.status >= 300 && r.status !== 404 && r.status !== 409) left.push(id);
          }
          previous = left;
        }
        const newShift = shift !== undefined && quotedShift.get(m.symbol) !== shift;
        if (shift !== undefined) quotedShift.set(m.symbol, shift);
        const ids = [];
        const resting = [];
        let refused = null;
        const still = new Set(previous ?? []);
        const standing = (standingQuotes.get(m.symbol) ?? []).filter((q) => still.has(q.id));
        const placed = [];
        for (const q of placingOrder(ladder, standing)) {
          let quote = q;
          let r = await place(maker, m, q.side, q.price, q.amount, jump ? 'GTC-TAKE' : 'GTC');
          if (!m.swap && r.status >= 300 && r.json?.intafacedCode === 'trade.price_band') {
            const band = await bandOf(maker, m, q.side, q.price, q.amount);
            const edged = bandEdgeQuote(q, band, { tick: m.tick, lot: m.lot });
            if (edged) {
              log(`${m.symbol} ${q.side} ${q.price} refused by the price band; quoted at its edge ${edged.price}`);
              quote = edged;
              r = await place(maker, m, edged.side, edged.price, edged.amount, jump ? 'GTC-TAKE' : 'GTC');
            } else log(`${m.symbol} ${q.side} ${q.price} refused by the price band; the order check named no edge to quote at`);
          }
          if (r.status === 201 && r.json?.id) {
            ids.push(r.json.id);
            if (r.json.status === 'open') {
              resting.push(quote);
              placed.push({ id: r.json.id, side: quote.side, price: quote.price });
            } else if (r.json.status !== 'closed')
              refused = `${r.status} ${r.json.status} ${(r.json.rejectCode ?? '').toString().slice(0, 120)}`.trim();
          } else if (m.swap && r.status === 200 && r.json?.orderId && LIVE_FUTURES.has(r.json.status)) {
            ids.push(r.json.orderId);
            resting.push(quote);
            placed.push({ id: r.json.orderId, side: quote.side, price: quote.price });
          } else refused = `${r.status} ${(r.json?.intafacedCode ?? r.json?.code ?? r.json?.error ?? r.text).toString().slice(0, 120)}`;
        }
        const stale = [];
        for (const id of previous ?? []) {
          const r = m.swap
            ? await maker.http('DELETE', `/api/v1/futures/orders/${encodeURIComponent(id)}`)
            : await maker.http('DELETE', `/api/v1/orders/${encodeURIComponent(id)}?symbol=${encodeURIComponent(m.symbol)}`);
          if (r.status >= 300 && r.status !== 404 && r.status !== 409) stale.push(id);
        }
        quoted.set(m.symbol, [...ids, ...stale]);
        const kept = new Set(stale);
        standingQuotes.set(m.symbol, [...placed, ...standing.filter((q) => kept.has(q.id))]);
        const rested = resting.length;
        log(
          `${m.symbol} TEST PRICE mid ${fromScaled(mid)} ${m.quote}${stillCycle ? ' (still)' : ''}: ${rested}/${ladder.length} quotes resting${refused ? `; last refusal ${refused}` : ''}`,
        );
        if (newShift) log(`${m.symbol} TEST PRICE shift ${shift} bps quoted`);
        done[m.symbol] = { held: false, resting: rested, ladder: ladder.length, shiftBps: shift === undefined ? null : String(shift) };
        if (takerCrosses({ still: stillCycle, cross: cfg.cross, rested, cycle, symbol: m.symbol, lastCrossMs: crossedAt.get(m.symbol) })) {
          const n = (crossings.get(m.symbol) ?? 0) + 1;
          await ensureFunds(taker, 'taker', [m.base, m.quote], 10).catch((err) => log(`taker top-up failed: ${err.message}`));
          for (const { k, level } of crossingLegs(n)) {
            const book = await maker
              .http('GET', `/api/v1/orderbook/${encodeURIComponent(m.symbol)}?limit=1`, null, { auth: false })
              .catch(() => null);
            const side = crossingSide(k);
            const best = crossingQuote(ladder, resting, side, book?.status === 200 ? book.json : null, level);
            if (!best) {
              log(`${m.symbol} no ${side} crossing this cycle: the book's top is not the maker's own level-${level} quote on that side`);
              continue;
            }
            crossings.set(m.symbol, k);
            const r = await place(taker, m, side, best.price, best.amount, 'IOC');
            const why = r.status === 201 ? '' : ` (${(r.json?.intafacedCode ?? r.json?.code ?? r.text).toString().slice(0, 120)})`;
            if (r.status === 201) crossedAt.set(m.symbol, Date.now());
            log(`${m.symbol} crossing trade by test_taker: ${side} ${best.amount} @ ${best.price} -> HTTP ${r.status}${why}`);
          }
        }
      }
      inactiveSince = null;
      try {
        writeCycleRecord(p, { pid: process.pid, runId, cycle, startedAt: readAt, endedAt: Date.now(), still: stillCycle, markets: done });
      } catch (err) {
        log(`cycle record not written (${err.message}); quoting goes on`);
      }
    } catch (err) {
      if (!stackNotActive(err)) throw err;
      inactiveSince ??= Date.now();
      if (Date.now() - inactiveSince > STACK_INACTIVE_LIMIT_MS) throw err;
      if (current) {
        quoted.delete(current);
        quotedShift.delete(current);
      }
      log(`stack not active (${err.message}); this cycle wrote nothing more, trying again next cycle`);
    }
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    const steps = Object.fromEntries([...walks].filter(([k]) => !TEST_PRICES[k]?.follows).map(([k, w]) => [k, w.steps]));
    fs.writeFileSync(p.walkFile, JSON.stringify({ seed: opts.seed, steps }), { mode: 0o600 });
    for (let waited = 0; waited < opts.seconds * 1000 && !STOP.requested; waited += 250) await sleep(250);
  }
  EXIT.reason ??= 'stop requested';
  log('stopping: cancelling the test market-maker orders');
  for (const m of markets) {
    if (!m.swap) {
      await maker.http('DELETE', `/api/v1/orders?symbol=${encodeURIComponent(m.symbol)}`).catch(() => null);
      continue;
    }
    for (const id of (await openFuturesQuoteIds(maker, m).catch(() => null)) ?? []) {
      await maker.http('DELETE', `/api/v1/futures/orders/${encodeURIComponent(id)}`).catch(() => null);
    }
  }
  return 0;
}

export const TAPE_CLIENT_PREFIX = 'LTEST-TAPE-';
export const TAPE_RETIME_ROUTE = '/internal/local-test/tape-retime';
export const HISTORY_REQUESTS_PER_SECOND = 40;
export const HISTORY_EDGE_WINDOW_MS = 60_000;

export function historyBudgetWait({ budget, lastEdgeAt, nowMs, windowMs = HISTORY_EDGE_WINDOW_MS }) {
  if (budget) {
    if (budget.remaining * 2 >= budget.limit) return 0;
    return Math.max(0, budget.endsAt - nowMs);
  }
  if (lastEdgeAt === 0) return 0;
  return Math.max(0, windowMs - (nowMs - lastEdgeAt));
}

export function readEdgeBudget(headers, seenAt) {
  const read = (name) => {
    const v = headers?.get?.(name);
    return typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  };
  const limit = read('x-ratelimit-limit');
  const remaining = read('x-ratelimit-remaining');
  const reset = read('x-ratelimit-reset');
  if (![limit, remaining, reset].every(Number.isFinite) || limit <= 0) return null;
  return { limit, remaining, endsAt: seenAt + reset * 1000 };
}

export function laterEdgeBudget(prev, next) {
  if (!next) return prev;
  if (!prev || next.endsAt > prev.endsAt + 1500) return next;
  if (prev.endsAt > next.endsAt + 1500) return prev;
  return next.remaining < prev.remaining ? next : prev;
}
export const HISTORY_MARKETS_PER_REQUEST = 2;

export const TAPE_RETRY_WAITS_MS = [2000, 5000, 10000];

export function transientTapeRefusal(reason) {
  return /unavailable|\bHTTP 5\d\d\b|^no result|^unknown\b/i.test(String(reason ?? ''));
}

export function tapeWindow({ nowMs, trades, stepMs, perBar = 1 }) {
  if (stepMs % perBar !== 0) throw new Error('the bar length must divide evenly by the trades per bar');
  const gap = stepMs / perBar;
  const end = Math.floor(nowMs / stepMs) * stepMs;
  return { startMs: end - trades * gap, stepMs: gap };
}

async function signedTradePost(stateDir, tradeUrl, route, body) {
  assertActiveLocalStack({ stateDir });
  const secrets = JSON.parse(fs.readFileSync(path.join(stateDir, 'secrets.json'), 'utf8'));
  if (!secrets?.internal) throw new Error('secrets.json has no internal secret');
  let contracts;
  try {
    contracts = await import(pathToFileURL(path.join(REPO, 'packages/contracts/dist/index.js')).href);
  } catch (err) {
    throw new Error(`packages are not built (${err.message}). Run: pnpm local:stack --rebuild`);
  }
  const raw = JSON.stringify(body);
  const res = await fetch(`${tradeUrl}${route}`, {
    redirect: 'error',
    method: 'POST',
    headers: { 'content-type': 'application/json', ...contracts.serviceAuthHeadersForBody('local-test-stack', secrets.internal, raw) },
    body: raw,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
  }
  return { status: res.status, json, text };
}

async function runHistory(opts, home) {
  const { paths: p, marker } = assertLocalTarget({ home, urls: [opts.edge] });
  assertActiveLocalStack({ stateDir: p.stateDir });
  if (runningPid(p))
    die(`the test market is running (pid ${runningPid(p)}); history needs a quiet book. Stop it first: pnpm local:market stop`);
  const stepMs = opts.stepMinutes * 60_000;
  const accounts = loadAccounts(p);
  const maker = new EdgeClient(opts.edge, accounts.maker);
  const taker = new EdgeClient(opts.edge, accounts.taker);
  log(`TEST TAPE HISTORY: ${opts.bars} bars of ${opts.stepMinutes}m per market, ${opts.perBar} TEST trades each. ${LABEL}`);
  log(`maker ${await maker.ensureAccount()} (${accounts.maker.handle}); taker ${await taker.ensureAccount()} (${accounts.taker.handle})`);
  save(p, accounts);
  const outbox = path.join(p.stateDir, 'email-outbox.log');
  log(`maker email ${await maker.proveEmail(outbox)}; taker email ${await taker.proveEmail(outbox)}`);

  const wanted = opts.symbols ?? DEFAULT_SYMBOLS;
  const markets = (await discoverMarkets(maker, wanted)).filter((m) => !m.swap);
  if (markets.length === 0) die(`none of ${wanted.join(', ')} is an active, orderable spot market on this stack`);
  const blockers = await preflight(
    maker,
    markets.map((m) => m.symbol),
  );
  if (blockers.length) {
    for (const b of blockers) log(`  - ${b}`);
    die('the services refuse orders on this stack (reasons above); run local-test-gates.mjs apply and verify first', 3);
  }
  const assets = [...new Set(markets.flatMap((m) => [m.base, m.quote]))];
  await ensureFunds(maker, 'maker', assets, 1);
  await ensureFunds(taker, 'taker', assets, 10);

  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(p.walkFile, 'utf8'));
  } catch {
  }
  const steps = { ...(saved.seed === opts.seed ? saved.steps : {}) };
  const runId = crypto.randomBytes(3).toString('hex');
  let counter = 0;
  let nextSlot = 0;
  let lastEdgeAt = 0;
  let budget = null;
  for (const client of [maker, taker]) {
    client.onReply = (headers) => {
      lastEdgeAt = Date.now();
      budget = laterEdgeBudget(budget, readEdgeBudget(headers, lastEdgeAt));
    };
  }
  const pace = async () => {
    const now = Date.now();
    const at = Math.max(now, nextSlot);
    nextSlot = at + Math.ceil(1000 / HISTORY_REQUESTS_PER_SECOND);
    if (at > now) await sleep(at - now);
    lastEdgeAt = Date.now();
  };
  const orderBody = (m, side, price, amount, tif) => ({
    symbol: m.symbol,
    type: 'limit',
    side,
    amount,
    price,
    ...(tif === 'IOC' ? { timeInForce: 'IOC' } : { timeInForce: 'GTC', postOnly: true }),
    clientOrderId: `${TAPE_CLIENT_PREFIX}${runId}-${(counter += 1)}`,
  });
  const placeBatch = async (client, orders) => {
    for (let attempt = 1; ; attempt += 1) {
      await pace();
      const r = await client.http('POST', '/api/v1/orders/batch', { orders });
      if (r.status !== 429 || attempt >= 4) return r;
      const wait = Math.min(60, Math.max(1, Number(r.json?.retryAfterSeconds) || 5));
      log(`Edge asked to wait ${wait}s (edge.rate_limited); sending the same orders again then`);
      nextSlot = Math.max(nextSlot, Date.now() + wait * 1000);
    }
  };
  const refusal = (r) => `HTTP ${r.status} ${(r.json?.intafacedCode ?? r.json?.code ?? r.json?.error ?? r.text).toString().slice(0, 160)}`;
  const itemRefusal = (item) =>
    `${item?.status ?? 'no result'} ${(item?.error?.intafacedCode ?? item?.error?.code ?? item?.error?.message ?? '').toString().slice(0, 160)}`;
  const resultsOf = (r, n) =>
    r.status === 200 && Array.isArray(r.json?.results) && r.json.results.length === n
      ? r.json.results
      : Array.from({ length: n }, () => ({ status: 'refused', error: { message: refusal(r) } }));
  const wantTrades = opts.bars * opts.perBar;

  const books = [];
  for (const m of markets) {
    const tape = await maker.http('GET', `/api/v1/trades/${encodeURIComponent(m.symbol)}?limit=1`, null, { auth: false });
    if (!Array.isArray(tape.json)) {
      log(`${m.symbol}: could not read the public tape (${refusal(tape)}); skipped`);
      books.push({ m, done: false });
      continue;
    }
    if (tape.json.length > 0) {
      log(`${m.symbol}: already has trades, so history is not written (it goes only on a fresh market); skipped`);
      books.push({ m, done: true });
      continue;
    }
    const cfg = TEST_PRICES[m.symbol];
    const walk = createPriceWalk({ seed: opts.seed, symbol: m.symbol, startScaled: toScaled(cfg.start), tickScaled: m.tick });
    if (steps[m.symbol]) walk.advance(steps[m.symbol]);
    books.push({ m, cfg, walk, made: 0, writing: true });
  }

  const stopMarket = async (b) => {
    b.writing = false;
    await maker.http('DELETE', `/api/v1/orders?symbol=${encodeURIComponent(b.m.symbol)}`).catch(() => null);
  };
  const writeRound = async (n, lane) => {
    if (!lane.some((b) => b.writing)) return false;
    for (const b of lane.filter((x) => x.writing)) {
      [b.level] = buildLadder({
        mid: b.walk.next(),
        tick: b.m.tick,
        lot: b.m.lot,
        minAmount: b.m.minAmount,
        minCost: b.m.minCost,
        levels: 1,
        halfSpreadBps: 6n,
        stepBps: 9n,
        levelNotional: toScaled(b.cfg.notional),
      }).filter((q) => q.side === (crossingSide(n) === 'buy' ? 'sell' : 'buy'));
      if (!b.level) {
        log(`${b.m.symbol}: no TEST tape level for trade ${n}; stopping this market`);
        await stopMarket(b);
      }
    }
    if (!lane.some((b) => b.writing)) return false;
    let todo = lane.filter((b) => b.writing);
    for (let attempt = 0; todo.length > 0; attempt += 1) {
      const failed = await placeTrade(n, todo);
      todo = [];
      for (const { b, what, reason } of failed) {
        const wait = TAPE_RETRY_WAITS_MS[attempt];
        if (wait !== undefined && transientTapeRefusal(reason)) {
          log(`${b.m.symbol}: TEST tape ${what} ${n} refused (${reason}); trying it again in ${wait / 1000}s`);
          await maker.http('DELETE', `/api/v1/orders?symbol=${encodeURIComponent(b.m.symbol)}`).catch(() => null);
          todo.push(b);
          continue;
        }
        log(`${b.m.symbol}: TEST tape ${what} ${n} refused (${reason}); stopping this market`);
        await stopMarket(b);
      }
      if (todo.length > 0) await sleep(TAPE_RETRY_WAITS_MS[attempt]);
    }
    return true;
  };
  const placeTrade = async (n, live) => {
    const failed = [];
    const rested = resultsOf(
      await placeBatch(
        maker,
        live.map((b) => orderBody(b.m, b.level.side, b.level.price, b.level.amount, 'GTC')),
      ),
      live.length,
    );
    const crossing = [];
    for (const [i, b] of live.entries()) {
      if (rested[i]?.status === 'success') crossing.push(b);
      else failed.push({ b, what: 'maker order', reason: itemRefusal(rested[i]) });
    }
    if (crossing.length === 0) return failed;
    const hits = resultsOf(
      await placeBatch(
        taker,
        crossing.map((b) => orderBody(b.m, crossingSide(n), b.level.price, b.level.amount, 'IOC')),
      ),
      crossing.length,
    );
    for (const [i, b] of crossing.entries()) {
      const hit = hits[i];
      if (hit?.status === 'success' && toScaled(String(hit.order?.filled ?? '0')) === toScaled(b.level.amount)) {
        b.made += 1;
        continue;
      }
      failed.push({
        b,
        what: 'trade',
        reason: hit?.status === 'success' ? `filled ${hit.order?.filled ?? '0'} of ${b.level.amount}` : itemRefusal(hit),
      });
    }
    return failed;
  };
  const writing = books.filter((b) => b.writing);
  const laneCount = Math.ceil(writing.length / HISTORY_MARKETS_PER_REQUEST);
  const lanes = Array.from({ length: laneCount }, (_, i) => writing.filter((_, j) => j % laneCount === i));
  await Promise.all(
    lanes.map(async (lane) => {
      try {
        for (let n = 1; n <= wantTrades; n += 1) if (!(await writeRound(n, lane))) break;
      } catch (err) {
        log(`TEST tape history stopped for ${lane.map((b) => b.m.symbol).join(', ')}: ${err.message}`);
        for (const b of lane) if (b.writing) await stopMarket(b);
      }
    }),
  );

  const retime = async (b) => {
    if (!b.walk) return b.done;
    steps[b.m.symbol] = b.walk.steps;
    if (b.made === 0) return false;
    const window = tapeWindow({ nowMs: Date.now(), trades: b.made, stepMs, perBar: opts.perBar });
    const r = await signedTradePost(p.stateDir, `http://${LOCAL_HOST}:${marker.ports.trade}`, TAPE_RETIME_ROUTE, {
      marketId: b.m.id,
      ...window,
    });
    if (r.status !== 200) {
      log(`${b.m.symbol}: ${b.made} TEST trades made, but svc-trade refused to move them into the past (${refusal(r)})`);
      return false;
    }
    log(
      `${b.m.symbol}: ${r.json.trades} TEST trades now span ${r.json.firstTs} .. ${r.json.lastTs} (${opts.perBar} per ${opts.stepMinutes}m bar)`,
    );
    return b.made === wantTrades;
  };
  const results = [];
  for (const b of books) results.push(await retime(b).catch((err) => (log(`${b.m.symbol}: ${err.message}`), false)));
  fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(p.walkFile, JSON.stringify({ seed: opts.seed, steps }), { mode: 0o600 });
  const rest = historyBudgetWait({ budget, lastEdgeAt, nowMs: Date.now() });
  if (rest > 0) {
    log(`Waiting ${Math.ceil(rest / 1000)}s for Edge's one-minute budget to start fresh for what runs next`);
    await sleep(rest);
  } else if (budget) {
    log(`Edge budget left for what runs next: ${budget.remaining} of ${budget.limit} this window, so no wait`);
  }
  return results.every(Boolean) ? 0 : 1;
}

export const FUTURES_QUOTE_LEVERAGE = '5';
const LIVE_FUTURES = new Set(['pending', 'held', 'submitting', 'open', 'submit_unknown']);

async function prepareFuturesMaker(maker) {
  const say = (what, r, ok) => log(`maker ${what}: ${ok ? 'ok' : `HTTP ${r.status} ${r.text.slice(0, 160)}`}`);
  const mode = await maker.http('PUT', '/api/v1/futures/position-mode', { mode: 'hedge', clientModeId: 'LTEST-maker-position-mode-hedge' });
  say('position mode hedge', mode, mode.status === 200);
  const adl = await maker.http('POST', '/api/v1/futures/adl-disclosure/ack', {});
  say('ADL notice acknowledged', adl, adl.status === 200);
}

async function topMarginTier(maker, m) {
  const r = await maker.http('GET', `/api/v1/futures/tiers?symbol=${encodeURIComponent(m.symbol)}`);
  const top = r.status === 200 && Array.isArray(r.json?.tiers) ? r.json.tiers.length : 0;
  log(`maker accepts TEST margin tier on ${m.symbol}: ${top > 0 ? `tier ${top}` : `HTTP ${r.status} ${r.text.slice(0, 160)}`}`);
  return top;
}

function placeFutures(client, m, side, price, amount, clientOrderId, confirmTier) {
  return client.http('POST', '/api/v1/futures/orders', {
    symbol: m.symbol,
    side,
    type: 'limit',
    amount,
    price,
    leverage: FUTURES_QUOTE_LEVERAGE,
    clientOrderId,
    ...(confirmTier ? { confirmTier } : {}),
  });
}

async function openFuturesQuoteIds(maker, m) {
  const r = await maker.http('GET', `/api/v1/futures/orders?scope=open&limit=100&symbol=${encodeURIComponent(m.symbol)}`);
  return r.status === 200 && Array.isArray(r.json) ? r.json.filter((o) => !o.reduceOnly).map((o) => o.orderId) : null;
}

export const STALE_AFTER_MS = 2 * 60 * 1000;
function readRecord(p) {
  const rec = stackRecords(p.stateDir)[MAKER_RECORD];
  return Number.isInteger(rec?.pid) ? rec : null;
}
const forgetRecord = (p) => writeStackRecord(p.stateDir, MAKER_RECORD, null);
function runningPid(p) {
  const rec = readRecord(p);
  if (!rec) return null;
  const argv = rec.argv ?? [process.execPath, SCRIPT, '__run', ...(rec.args ?? [])];
  return processRecordMatches({ ...rec, argv }, readProcessIdentity(rec.pid)) ? rec.pid : null;
}

export function unquotedMarkets(logText) {
  const lines = String(logText ?? '').split('\n');
  let from = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1)
    if (/\[TEST MARKET\] .*\. seed=\S+, requote every /.test(lines[i])) {
      from = i;
      break;
    }
  const run = from === -1 ? [] : lines.slice(from + 1);
  const announced = [];
  const quoted = new Set();
  for (const line of run) {
    const named = /\[TEST MARKET\] (\S+): (?:TEST PRICE reference |quoted around )/.exec(line);
    if (named && !announced.includes(named[1])) announced.push(named[1]);
    const rested = /\[TEST MARKET\] (\S+) TEST PRICE mid \S+ \S+: (\d+)\/\d+ quotes resting/.exec(line);
    if (rested && Number(rested[2]) > 0) quoted.add(rested[1]);
  }
  return { announced, waiting: announced.filter((s) => !quoted.has(s)) };
}

export function shiftQuoted(logText, symbol, bps, since) {
  const want = `[TEST MARKET] ${symbol} TEST PRICE shift ${BigInt(bps)} bps quoted`;
  for (const line of String(logText ?? '').split('\n')) {
    if (!line.endsWith(want)) continue;
    const at = Date.parse(line.slice(0, line.indexOf(' ')));
    if (Number.isFinite(at) && at >= since.getTime()) return true;
  }
  return false;
}

export function makerShiftQuoted(symbol, bps, since, { home = os.homedir() } = {}) {
  try {
    return shiftQuoted(fs.readFileSync(stackPaths(home).log, 'utf8'), symbol, bps, since);
  } catch {
    return false;
  }
}

export function makerUnquoted({ home = os.homedir() } = {}) {
  try {
    return unquotedMarkets(fs.readFileSync(stackPaths(home).log, 'utf8'));
  } catch {
    return { announced: [], waiting: [] };
  }
}

export const MARKET_OFF_CUSTODY_OFF = 'off (custody off: our own order book is off, so its TEST market maker does not run)';

export function marketStatus({ home = os.homedir(), now = Date.now() } = {}) {
  const p = stackPaths(home);
  const rec = readRecord(p);
  if (!rec)
    return {
      state: 'off',
      pid: null,
      ageMs: null,
      text: stackCustodyOff(p.stateDir) ? MARKET_OFF_CUSTODY_OFF : 'not started (pnpm local:market)',
    };
  let ageMs = null;
  try {
    ageMs = Math.max(0, now - fs.statSync(p.log).mtimeMs);
  } catch {
  }
  const ago = ageMs === null ? 'no log yet' : `last log ${fmtAge(ageMs)} ago`;
  const pid = runningPid(p);
  if (!pid)
    return { state: 'down', pid: rec.pid, ageMs, text: `DOWN (was running, ${ago}; pnpm local:market ensure restarts it; why: ${p.log})` };
  if (ageMs === null || ageMs > staleAfterMs(rec.args)) return { state: 'stale', pid, ageMs, text: `STALE (${ago}; log ${p.log})` };
  return { state: 'ok', pid, ageMs, text: `ok (${ago})` };
}
function fmtAge(ms) {
  const s = Math.round(ms / 1000);
  return s < 120 ? `${s}s` : s < 7200 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
}

function acquireStartLock(p) {
  const lock = path.join(p.runDir, 'market.lock');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
      return () => fs.rmSync(lock, { force: true });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let holderAlive = false;
      try {
        const holder = Number(fs.readFileSync(lock, 'utf8'));
        process.kill(holder, 0);
        holderAlive = holder !== process.pid && Date.now() - fs.statSync(lock).mtimeMs < 60_000;
      } catch {
      }
      if (holderAlive) return null;
      fs.rmSync(lock, { force: true });
    }
  }
  return null;
}

async function startBackground(p, args, { wait }) {
  fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(p.log), { recursive: true, mode: 0o700 });
  const release = acquireStartLock(p);
  if (!release) return console.log('another start is in progress; not starting a second copy');
  try {
    if (runningPid(p)) return console.log(`already running (pid ${runningPid(p)}); log ${p.log}`);
    const fd = fs.openSync(p.log, 'a', 0o600);
    const argv = [process.execPath, SCRIPT, '__run', ...args];
    const child = spawn(argv[0], argv.slice(1), {
      cwd: REPO,
      detached: true,
      stdio: ['ignore', fd, fd],
      env: { PATH: process.env.PATH, HOME: os.homedir(), LOCAL_STACK_STATE: p.stateDir, ...slotEnv() },
    });
    child.unref();
    fs.closeSync(fd);
    const kernelStart = readKernelStart(child.pid) ?? undefined;
    writeStackRecord(p.stateDir, MAKER_RECORD, { pid: child.pid, startedAt: nowIso(), kernelStart, args, argv });
    console.log(`test market starting (pid ${child.pid}). Watch: tail -f ${p.log}`);
  } finally {
    release();
  }
  if (!wait) return;
  await sleep(6000);
  const tail = fs.readFileSync(p.log, 'utf8').trim().split('\n').slice(-6).join('\n');
  console.log(tail);
  if (!runningPid(p)) console.log('(it exited; the lines above say why)');
}

export const CUSTODY_ON_ONLY = new Set(['start', '__run', 'ensure', 'check', 'history']);
export const CUSTODY_OFF_MARKET =
  "this stack runs LEDGER_CUSTODY_LAYER off, as the launch build will, and INTAFACED's own order book (all this tool " +
  'quotes, trades and charts) is off with custody off; its funding would be customer money in our ledger. Nothing was ' +
  'funded, placed or written. Start the stack with LOCAL_STACK_CUSTODY_LAYER=on for the journeys marked Later: custody.';

async function main() {
  const [cmd = 'start', ...rest] = process.argv.slice(2);
  const positionals = cmd === 'move' ? 2 : cmd === 'hold' || cmd === 'release' ? 1 : 0;
  const opts = parseArgs(rest.slice(positionals).filter((a) => a !== '__run'));
  let guard;
  try {
    guard = assertLocalTarget({ urls: [opts.edge] });
  } catch (err) {
    if (err instanceof GuardError) die(err.message);
    throw err;
  }
  const p = guard.paths;
  if (CUSTODY_ON_ONLY.has(cmd) && stackCustodyOff(p.stateDir)) {
    const said = `${cmd === 'history' ? 'no TEST chart history written' : 'TEST market maker not started'}: ${CUSTODY_OFF_MARKET}`;
    if (cmd !== '__run') console.log(said);
    return;
  }
  if (cmd === '__run') {
    ECHO = false;
    let code = 1;
    try {
      code = await runLoop(opts, os.homedir());
    } catch (err) {
      EXIT.reason = `crashed: ${err?.stack ?? err}`;
      log(`FATAL ${EXIT.reason}`);
    }
    process.exit(code);
  }
  if (cmd === 'stop') {
    const pid = runningPid(p);
    if (!pid) {
      const had = readRecord(p);
      forgetRecord(p);
      return console.log(had ? 'test market was already down; forgot it, so ensure will not restart it' : 'test market is not running');
    }
    process.kill(pid, 'SIGTERM');
    if (!(await waitForExit(() => Boolean(runningPid(p)))))
      die(`pid ${pid} is still cancelling orders after ${STOP_CAP_MS / 1000} s; it has not stopped (check ${p.log})`);
    forgetRecord(p);
    return console.log('test market stopped, resting test orders cancelled');
  }
  if (cmd === 'status') {
    const st = marketStatus();
    console.log(`test market: ${st.text}${st.pid ? `; pid ${st.pid}` : ''}`);
    process.exitCode = st.state === 'down' || st.state === 'stale' ? 1 : 0;
    return;
  }
  if (cmd === 'check' || opts.foreground) {
    if (runningPid(p)) die(`the background test market is running (pid ${runningPid(p)}); stop it first (pnpm local:market stop)`);
    process.exit(await runLoop({ ...opts, ...(cmd === 'check' ? { seconds: 2 } : {}) }, os.homedir()));
  }
  if (cmd === 'history') process.exit(await runHistory(opts, os.homedir()));
  if (cmd === 'unshift') {
    const shifts = readShifts(p);
    const cleared = [...shifts.keys()];
    const released = [...readHolds(p).keys()];
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(p.shiftFile, JSON.stringify({}), { mode: 0o600 });
    fs.writeFileSync(p.holdFile, JSON.stringify({}), { mode: 0o600 });
    console.log(cleared.length ? `TEST PRICE shift cleared for ${cleared.join(', ')}` : 'no TEST PRICE shift to clear');
    return console.log(released.length ? `hold released for ${released.join(', ')}` : 'no hold to release');
  }
  if (cmd === 'still' || cmd === 'live') {
    const want = cmd === 'still';
    const readCycle = () => {
      try {
        return JSON.parse(fs.readFileSync(p.cycleFile, 'utf8'));
      } catch {
        return null;
      }
    };
    const pid = runningPid(p);
    const now = Date.now();
    const newest = readCycle();
    const already = Boolean(pid) && newest?.pid === pid && Boolean(newest.still) === want && stillThisCycle(readStill(p), now) === want;
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    if (want) fs.writeFileSync(p.stillFile, JSON.stringify({ askedAt: now }), { mode: 0o600 });
    else fs.rmSync(p.stillFile, { force: true });
    if (!pid) return console.log(`the test market is not running; it starts ${cmd} when it does`);
    if (already) return console.log(`the test market is ${cmd}`);
    const until = now + 4 * opts.seconds * 1000 + 60_000;
    while (!stillTaken(readCycle(), { still: want, askedAt: now, pid })) {
      if (Date.now() > until || !runningPid(p)) die(`no cycle of the running test market went ${cmd} in time (see ${p.log})`);
      await sleep(250);
    }
    return console.log(
      want ? 'the test market is still: no walk and no crossing until live, or an hour without a new still' : 'the test market is live',
    );
  }
  if (cmd === 'hold' || cmd === 'release') {
    const [symbol] = rest;
    if (!TEST_PRICES[symbol]) die(`${cmd} needs a TEST market (${Object.keys(TEST_PRICES).join(', ')})`, 2);
    const holds = readHolds(p);
    const askedAt = Date.now();
    if (cmd === 'hold') holds.set(symbol, askedAt);
    else holds.delete(symbol);
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(p.holdFile, JSON.stringify(Object.fromEntries(holds)), { mode: 0o600 });
    if (cmd === 'release') return console.log(`${symbol} released; the running market quotes it from its next cycle`);
    if (!runningPid(p)) return console.log(`${symbol} held; the test market is not running, so nothing quotes it`);
    const until = askedAt + 4 * opts.seconds * 1000 + 60_000;
    while (!holdTaken(readHeld(p), symbol, askedAt)) {
      if (Date.now() > until || !runningPid(p)) {
        holds.delete(symbol);
        fs.writeFileSync(p.holdFile, JSON.stringify(Object.fromEntries(holds)), { mode: 0o600 });
        die(`${symbol}: no cycle of the running test market passed it by in time; hold withdrawn (see ${p.log})`);
      }
      await sleep(250);
    }
    return console.log(`${symbol} held: its quotes rest as they are and nothing crosses them until release`);
  }
  if (cmd === 'move') {
    const [symbol, pct] = rest;
    const bps = parseShift(pct);
    if (!TEST_PRICES[symbol] || TEST_PRICES[symbol].follows)
      die(
        `move needs a walked TEST market (${Object.keys(TEST_PRICES)
          .filter((k) => !TEST_PRICES[k].follows)
          .join(', ')})`,
        2,
      );
    if (bps === null) die(`move needs a percent from -50% to +100%, like +2% or -6% (got ${JSON.stringify(pct ?? '')})`, 2);
    const shifts = readShifts(p);
    if (bps === 0n) shifts.delete(symbol);
    else shifts.set(symbol, bps);
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(p.shiftFile, JSON.stringify(Object.fromEntries([...shifts].map(([k, v]) => [k, v.toString()]))), { mode: 0o600 });
    return console.log(
      `${symbol} TEST PRICE shift ${bps === 0n ? 'cleared' : `${bps} bps`}; the running market quotes it from its next cycle`,
    );
  }
  if (cmd === 'ensure') {
    const rec = readRecord(p);
    if (runningPid(p)) return console.log(`already running (pid ${runningPid(p)})`);
    if (!rec) return console.log('not started; leaving it off (pnpm local:market starts it)');
    console.log(`was running (pid ${rec.pid}) and is not now; starting it again with the same options`);
    return startBackground(p, rec.args ?? [], { wait: false });
  }
  if (cmd !== 'start')
    die(
      `unknown command "${cmd}". Use: start | stop | status | ensure | check | history | move | unshift | hold | release | still | live`,
      2,
    );
  await startBackground(p, startArgs(rest), { wait: true });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
