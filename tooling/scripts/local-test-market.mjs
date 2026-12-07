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

// ── Containment guard (exported for tests) ──────────────────────────────────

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

/** Throws GuardError unless this machine has the local test stack and every URL is its own 127.0.0.1 port. */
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

// ── Decimal helpers: scaled bigint, 8 places. No JS number ever holds money. ─

const SCALE_DIGITS = 8;
const ONE = 10n ** BigInt(SCALE_DIGITS);

export function toScaled(text) {
  if (typeof text !== 'string' || !/^\d+(\.\d+)?$/.test(text)) throw new Error(`not a plain decimal string: ${String(text)}`);
  const [whole, frac = ''] = text.split('.');
  if (frac.length > SCALE_DIGITS) throw new Error(`more than ${SCALE_DIGITS} decimal places: ${text}`);
  return BigInt(whole) * ONE + BigInt(frac.padEnd(SCALE_DIGITS, '0'));
}
/** Like toScaled, but rounds a longer fraction DOWN to 8 places. For reading balances: trade fills can leave a balance with more places than the 8 this script quotes in. */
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

// ── Deterministic price walk (exported for tests) ───────────────────────────

/** mulberry32 over a 32-bit seed from sha256(seed:symbol). Pure and portable. */
function rngFor(seed, symbol) {
  let a = crypto.createHash('sha256').update(`${seed}:${symbol}`).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // a unit fraction for randomness only, never money
  };
}

/**
 * A bounded random walk with gentle pull back to the starting reference, in whole
 * basis points on a scaled bigint price, snapped to the market tick. Same seed + symbol +
 * start gives the same series. `startScaled` is a TEST PRICE.
 */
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
      const pullBps = ((price - startScaled) * 10000n) / startScaled / 40n; // 1/40 of the distance, in bps
      let bps = move - pullBps;
      if (bps === 0n) bps = rand() < 0.5 ? 1n : -1n; // never freeze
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

// ── Quote ladder (exported for tests) ───────────────────────────────────────

/**
 * Layered post-only quotes around `mid`. Bids round down, asks round up to the tick; the
 * size of each level is a notional (in quote units) divided by the level price, rounded to
 * the lot step and raised if it would fall under the market's minimum amount or cost.
 */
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

/**
 * A refused quote moved to the edge of the market's price band, or null (exported for tests). svc-trade refuses a buy
 * priced above the band, or a sell below it, with `trade.price_band`, and its order check (POST /api/v1/orders/preview)
 * names the band's edges (`refusals[].data`: low, high). The band is centred on the book's touch. So when the maker's own
 * quotes are gone (it was stopped and started again) and someone else's order rests far off on one side, every quote at
 * the walk's price on the other side is refused, every cycle, and that side of the book never comes back. (Failure it
 * prevents: J-portfolio-04 #1–#7 on main, runs 1247 to 1265. A TEST buy rested at 80% of the BTC/USDT bid, J-ops-console-08
 * #7 stopped and restarted the maker, and the maker's bids stayed refused. With no bids, the band's buy edge sat under the
 * best ask, so no buy could take it.) A quote at the band's edge rests and moves the touch toward the walk, and the next
 * cycle's ladder fits. A buy moved down keeps its notional (more of the base, on the lot), so it stays above the market's
 * minimum cost. No edge named, or an edge not nearer the book than the refused price, gives null.
 */
export function bandEdgeQuote(quote, band, { tick, lot }) {
  const named = quote.side === 'buy' ? band?.high : band?.low;
  if (typeof named !== 'string' || !/^\d+(\.\d+)?$/.test(named)) return null;
  const price = toScaled(quote.price);
  const edge = quote.side === 'buy' ? floorTo(toScaledFloor(named), tick) : ceilTo(toScaledFloor(named), tick);
  if (edge <= 0n || (quote.side === 'buy' ? edge >= price : edge <= price)) return null;
  const amount = quote.side === 'buy' ? ceilTo((price * toScaled(quote.amount)) / edge, lot) : toScaled(quote.amount);
  return { ...quote, price: fromScaled(edge), amount: fromScaled(amount) };
}

/**
 * The maker quote a crossing trade meets, or null (exported for tests). It is the other side's level-0 quote of this
 * cycle's ladder, resting at the ladder's own price and amount, and only when the book's top level on that side, read
 * just before the crossing, is exactly that quote: the same price and the same size. The taker's IOC takes every order
 * at that price or better, best first, so with anything else at or ahead of the maker's quote (a person's order one cent
 * above the best bid, a person's order at the same price queued first, or the maker's quote part-filled), it would
 * trade with someone other than the maker. Then there is no crossing. (Failure it prevents: run 42171557580, J-cex-spot-01
 * #7 to #11, a person's TEST buy one cent above the best bid part-filled by test_taker. Main's crossing priced at the
 * level-0 quote whether or not anything was ahead of it, and this head's earlier fallback to a deeper resting quote
 * swept further.)
 */
export function crossingQuote(ladder, resting, side, book, level = 0) {
  const want = side === 'buy' ? 'sell' : 'buy';
  // `level` 1 is the third leg of a turn (`crossingLegs`), once this turn's own first leg took the level-0 quote: the
  // book's top on that side must then be the maker's level-1 quote, alone, by the same rule.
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

/** The price band svc-trade's order check names for this order ({ low, high }), or null when it names none. */
async function bandOf(client, m, side, price, amount) {
  const r = await client
    .http('POST', '/api/v1/orders/preview', { symbol: m.symbol, type: 'limit', side, amount, price, timeInForce: 'GTC', postOnly: true })
    .catch((err) => {
      // The stack's guard refusing (a service restarting) stops the cycle, as for every other write (#7110).
      if (stackNotActive(err)) throw err;
      return null;
    });
  const refusal = (r?.status === 200 && Array.isArray(r.json?.refusals) ? r.json.refusals : []).find((x) => x?.code === 'trade.price_band');
  return refusal?.data ?? null;
}

// ── TEST PRICE table: invented, illustrative starting points ────────────────
// Not a feed and not quotes. Quote-currency amounts per level are for sizing only.
export const TEST_PRICES = {
  'BTC/USDT': { start: '65000', notional: '3000' },
  'BTC/USDC': { start: '65000', notional: '3000' },
  'ETH/USDT': { start: '2600', notional: '2000' },
  'ETH/USDC': { start: '2600', notional: '2000' },
  'IFC/USDT': { start: '1', notional: '500' },
  // The labelled TEST spot market with no dollar side (`local-test-gates.mjs apply` lists it). Notional is in BTC.
  'ETH/BTC': { start: '0.04', notional: '0.05' },
  // The labelled TEST perpetual (`local-test-gates.mjs futures` lists it). Its mark comes from the BTC/USDT book
  // (TRADE_FUTURES_INDEX_SPOT_MARKETS), so it is quoted around that book's own mid each cycle (`quoteOrder`) and stays
  // inside the band and the market-open slippage cap around that mark.
  // Quotes go through the futures book; no crossings by test_taker, whose account carries no futures terms.
  'BTC/USDT:USDT': { start: '65000', notional: '3000', follows: 'BTC/USDT', cross: false },
  'XAU/USD': { start: '2650', notional: '3000' },
  'XAG/USD': { start: '31', notional: '1500' },
  'WTI/USD': { start: '72', notional: '1500' },
  'BRENT/USD': { start: '76', notional: '1500' },
  'NATGAS/USD': { start: '2.8', notional: '1500' },
};
/**
 * The markets in quoting order, each with the market it is centred on (exported for tests). A market that follows
 * another quoted in this run (`follows`, as the TEST perp follows the BTC/USDT book that marks it) comes after it and
 * is quoted around that book's own mid, read after the leader is requoted (`bookMid`), never around a walk of its
 * own: `history` advances only the spot walks, hundreds of steps, so a follower walking the same series from its own
 * step count sat at an unrelated point of it, up to about 1% from the book that marks it (failure it prevents:
 * J-derivatives-03 #9 on main runs 640 and 641, the reverse's market open found no bid within the 50 bps slippage cap
 * of the mark and ended `closed_only`, unfilled). A follower whose leader is not quoted in this run, or that follows
 * itself round a loop, walks on its own (`leader: null`).
 */
export function quoteOrder(markets, prices = TEST_PRICES) {
  const inRun = new Set(markets.map((m) => m.symbol));
  const followsIn = (m) => {
    const follows = prices[m.symbol]?.follows;
    return follows && follows !== m.symbol && inRun.has(follows) ? follows : null;
  };
  const out = [];
  const placed = new Set();
  // Each market right after the one it follows, so its leader's book is read just after that book was requoted.
  const visit = (m, leader) => {
    out.push({ market: m, leader });
    placed.add(m.symbol);
    for (const f of markets) if (!placed.has(f.symbol) && followsIn(f) === m.symbol) visit(f, m.symbol);
  };
  for (const m of markets) if (!placed.has(m.symbol) && !followsIn(m)) visit(m, null);
  // What is left follows round a loop: each walks on its own.
  for (const m of markets) if (!placed.has(m.symbol)) visit(m, null);
  return out;
}

/**
 * A `move` percent ("+2%", "-6%", "0.5%", "0%") as whole basis points, or null when it is not one. At most two decimal
 * places, and from -50% to +100%, so a shift can never quote a book at or below zero (exported for tests).
 */
export function parseShift(text) {
  const match = /^([+-]?)(\d{1,3})(?:\.(\d{1,2}))?%$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const bps = (BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))) * (match[1] === '-' ? -1n : 1n);
  return bps < -5000n || bps > 10000n ? null : bps;
}

/** A walk mid moved by a `move` shift in basis points, floored to the tick (exported for tests). */
export function shiftedMid(mid, bps, tick) {
  if (!bps) return mid;
  const moved = (mid * (10000n + bps)) / 10000n;
  return tick > 0n ? (moved / tick) * tick : moved;
}

/** The saved shifts, symbol to basis points; unreadable or absent is no shift. */
function readShifts(p) {
  try {
    const raw = JSON.parse(fs.readFileSync(p.shiftFile, 'utf8'));
    return new Map(Object.entries(raw ?? {}).map(([k, v]) => [k, BigInt(v)]));
  } catch {
    return new Map();
  }
}

/** The saved holds, symbol to the time (ms) the hold was asked for; unreadable or absent is no hold. */
function readHolds(p) {
  try {
    const raw = JSON.parse(fs.readFileSync(p.holdFile, 'utf8'));
    return new Map(Object.entries(raw ?? {}).filter(([, v]) => Number.isFinite(v)));
  } catch {
    return new Map();
  }
}

/** The cycles that passed a held market by: symbol to the start (ms) of the newest such cycle. */
function readHeld(p) {
  try {
    return JSON.parse(fs.readFileSync(p.heldFile, 'utf8')) ?? {};
  } catch {
    return {};
  }
}

/**
 * Whether the loop quotes `symbol` this cycle (exported for tests): not while it is held. A held market keeps the
 * ladder its last cycle left resting and gets no test_taker crossing, so for a journey that prices its own two orders
 * between that ladder's bid and ask, nobody else's order meets either. Failure it prevents: J-cex-spot-03 #8 priced a
 * buy midway between the maker's bid and ask, 6 bps from each, while the walk moves up to 12 bps every 8 s cycle. When
 * the walk moved down before the buy went in, the buy took the maker's new ask and was not resting (#7490's run
 * 42415885511); when it moved up before the sell, the maker's new bid stood above the buy, so the sell met the maker
 * and the person's own buy stayed open (main run 42419522734).
 */
export function quotesThisCycle(symbol, holds, now = Date.now()) {
  const askedAt = holds.get(symbol);
  return askedAt === undefined || now - askedAt > HOLD_MAX_MS;
}

/**
 * How long a hold lasts at most (exported for tests). A hold lives in a file (`holdFile`), so it outlives the process
 * that asked for it: a journey worker killed mid-step runs no `release`, and the world restore that clears it
 * (`unshift`) runs only when the next file starts. Past this it lapses and the market is quoted again, whatever else
 * failed (failure it prevents: a run aborted inside J-cex-spot-03 #8 left the shared stack's BTC/USDT book frozen for
 * every later run and every person using it). It is longer than a journey step may run (90 s, real-app.playwright.config.mjs),
 * so a step never loses its hold part-way.
 */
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

/**
 * The still market (exported for tests). While it is asked for, the loop quotes every walked market at the walk's
 * current price without stepping it (a `move` shift still applies), and test_taker crosses nothing: no price, mark,
 * margin tier, candle, last price or fee total on the stack changes unless someone else trades. It lives in a file
 * (`stillFile`) like a hold, so it lapses after STILL_MAX_MS if nobody asks for it again, and a stack a killed journey
 * run left still walks again on its own. The journeys ask for it before every file (world-restore.mjs), and a journey
 * file takes under an hour (JOURNEY_GLOBAL_TIMEOUT_MS), so it never lapses part-way through one.
 *
 * Failure class it removes (project-state #2065, 11 Nov): 19 of the 51 `flaky` issues opened from 4 to 11 Nov were a step
 * whose two reads or two orders the walk (up to 12 bps every 8 s cycle) or a crossing moved apart: a perpetual's margin
 * tier changed between review and order (#7885, #7625, #7451, #7215, #7527, #7638), a copy's ask was re-quoted away
 * (#7507, #7543), a candle, fee total or own-funds sum changed between two reads (#7871, #7907, #7868, #7745), a chart
 * moved under a click or a drag (#7791, #7814, #7641), the book jumped (#7640, #7546), the spread or band moved (#7912,
 * #7354). Each was fixed in its own file, with a `hold` around the step; this makes still the default for every file.
 */
export const STILL_MAX_MS = 3_600_000;

/** Whether this cycle is still: a still request asked for no more than STILL_MAX_MS ago (exported for tests). */
export function stillThisCycle(asked, now = Date.now()) {
  return Number.isFinite(asked?.askedAt) && now - asked.askedAt <= STILL_MAX_MS;
}

/** The saved still request, `{ askedAt }`, or null for a live market; unreadable or absent is live. */
function readStill(p) {
  try {
    return JSON.parse(fs.readFileSync(p.stillFile, 'utf8')) ?? null;
  } catch {
    return null;
  }
}

/** The mid a walked market is quoted at this cycle: a still cycle does not step the walk (exported for tests). */
export function walkedMid(walk, { still, shift, tick }) {
  return shiftedMid(still ? walk.current() : walk.next(), shift, tick);
}

/**
 * Whether test_taker crosses `symbol` this cycle: never on a still cycle; otherwise, when the market crosses and quotes
 * rest, on its turn (`crossesOn`) or when its last crossing was in an earlier UTC minute (`missedMinute`) (exported for
 * tests).
 */
export function takerCrosses({ still, cross, rested, cycle, symbol, nowMs = Date.now(), lastCrossMs }) {
  return !still && cross !== false && rested > 0 && (crossesOn(cycle, symbol) || missedMinute(lastCrossMs, nowMs));
}

/**
 * Whether a market that has crossed has not crossed yet in the current UTC minute (exported for tests), so every live
 * minute gets a trade and so a closed 1m bar while a cycle takes under a minute. The turn alone is every sixth cycle,
 * and a cycle is its 8 s wait plus its own work: on a loaded journeys runner a cycle took about 16 s, so BTC/USDT traded
 * about every 2 minutes and half the 1m bars had no trade. (Failure it prevents: main's run 43634063912, shard 37, cycles
 * of 16 to 35 s; J-algo-dev-04 #2's paper run, which needs four traded 1m bars to fill a crossing of its averages, had
 * no fill in 12 minutes, #8390.)
 */
export function missedMinute(lastCrossMs, nowMs = Date.now()) {
  return Number.isFinite(lastCrossMs) && Math.floor(nowMs / 60_000) > Math.floor(lastCrossMs / 60_000);
}

/** Whether a cycle record of the running maker shows `still` (true or false) in a cycle started after `askedAt` (exported for tests). */
export function stillTaken(cycle, { still, askedAt, pid }) {
  return Boolean(cycle && cycle.pid === pid && cycle.startedAt > askedAt && Boolean(cycle.still) === still);
}

/** Whether a cycle that started after a hold was asked for has passed the market by (exported for tests). */
export function holdTaken(held, symbol, askedAt) {
  return Number.isFinite(held?.[symbol]) && held[symbol] > askedAt;
}

/** The mid of a book's best bid and best ask (a public order book answer), scaled; null when either side is empty. */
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
/**
 * The markets `history --markets journeys` writes past trades on (the journeys shards and the revert probe): the spot
 * markets whose charts, candles or tape a journey reads (local-test-market-history.test.mjs fails when a journey that
 * reads them names a market missing here). The tape is about 5040 real TEST orders through the stack and most of a
 * journeys shard's boot: on 13 Nov, on main 233e1c4773 with only this changed, CI run 43391038048 wrote six markets in
 * 193 s and run 43391059746 these four in 149 s. ETH/BTC and ETH/USDC keep their live TEST market maker trades; no
 * journey reads their past. One market per request instead (six lanes, run 43392547118) was slower: 6.1 minutes for the
 * step against 4.6. Without --markets, history still writes every default market.
 */
export const HISTORY_SYMBOLS = Object.freeze(['BTC/USDT', 'BTC/USDC', 'ETH/USDT', 'IFC/USDT']);
// Funded to this level by `local:fund` (real ledger deposits, LOCAL-TEST- rail refs); the taker gets a tenth.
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

// ── Logging ─────────────────────────────────────────────────────────────────

let LOG_FILE = null;
let ECHO = true; // background child: stdout already is the log file
const nowIso = () => new Date().toISOString();
function log(line) {
  const text = `${nowIso()} [TEST MARKET] ${line}`;
  if (ECHO) process.stdout.write(`${text}\n`);
  if (LOG_FILE) {
    try {
      fs.appendFileSync(LOG_FILE, `${text}\n`, { mode: 0o600 });
    } catch {
      /* console copy remains */
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * How long `stop` waits for the market to exit after SIGTERM. The market finishes its start-up funding before it sees
 * the stop, then cancels its resting orders: on main run 42408792979, shard 30, it got SIGTERM at 20:11:24.731 and was
 * still funding at 20:11:54.959 (ten transfers at about 3.5 s each), about 40 s in all. The old 20 s wait returned
 * success while it ran, and the next setup command refused, so the whole shard sent no report (#7485). 90 s is over
 * twice that, and under the 120 s a journey's `tool()` gives a stack tool.
 */
export const STOP_CAP_MS = 90_000;

/** True once `alive()` reads false, polling every `poll` ms; false when `cap` ms pass first. It never guesses. */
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

// ── Exit logging ────────────────────────────────────────────────────────────
// Failure it prevents: the market stopped twice overnight and the second time the log ended with no
// word on why (a stop nobody noticed for 30+ minutes). Every exit path now writes one EXIT line.
// SIGKILL and a power cut cannot be caught; for those the log simply ends and `status` shows STALE.

export const STOP = { requested: false };
const EXIT = { reason: null };

/** Route every way this process can end into the log. Pass the log file; echo to the console is switched off. */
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

// ── Edge client (the real customer-facing front door) ───────────────────────

class EdgeClient {
  constructor(edge, account) {
    this.edge = edge;
    this.account = account;
    this.token = null;
    this.tokenAt = 0;
    /** Called with every Edge reply's headers (history reads Edge's budget from them). */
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
      /* non-JSON refusal */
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
  /**
   * New custodial orders need a proved email (RC-identity-01). Proves it the way a
   * person does: auth.requestEmailConfirmation, then the link from the LOCAL-TEST
   * outbox into auth.confirmEmail. Never writes email_verified_at itself.
   */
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
    /* first run */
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

// ── Preflight: read the gates that stop orders ──────────────────────────────

async function preflight(maker, symbols) {
  const blockers = [];
  const edgeHealth = await fetch(`${maker.edge.replace(/\/+$/, '')}/health`, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!edgeHealth) blockers.push('edge is not answering on its local port. Run: pnpm local:stack');
  // Gate 1: Edge refuses every NEW order unless matching's /health carries a halt flag.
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
  // Gate 2 + 3: lifecycle authority per market, as the same account would be judged.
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

/** Crossing side for the nth crossing in a market: buy, sell, buy, sell... so the taker's balances stay flat. */
export const crossingSide = (n) => (n % 2 === 1 ? 'buy' : 'sell');
/**
 * The three crossings a market's turn makes (exported for tests): this turn's side at the maker's level-0 quote, the
 * other side at its level-0 quote, then this turn's side again at its level-1 quote. With `n` odd (a buy first): the ask,
 * the bid, then the ask one level out. The bar's first trade, its open, is then strictly inside the bar: its high is
 * the level-1 ask above it and its low the bid below it, so a position entered at that open can reach both a stop loss
 * and a take profit on the same bar. Two legs were not enough: the open was always the bar's high or low, so an entry
 * at it was stopped out on its own bar and could never take profit there (J-algo-dev-05 #3 replayed as at #8404
 * `3016eeec` on main `1bff0b1`, run 43710208806). The next turn starts on the other side, so the taker stays flat.
 */
export const crossingLegs = (n) => [
  { k: n, level: 0 },
  { k: n + 1, level: 0 },
  { k: n, level: 1 },
];

/** How long the market waits out a stack whose services are not all up (a restart) before it ends. */
export const STACK_INACTIVE_LIMIT_MS = 5 * 60_000;

/** Whether `err` is the stack guard's refusal because a service is not up (`assertActiveLocalStack`), nothing else. */
export function stackNotActive(err) {
  return String(err?.message ?? '').startsWith('refusing: selected local stack is not active (');
}

/**
 * The new `ladder` in the order it is placed while the maker's own quotes from the cycle before (`standing`: `side` and a
 * decimal `price` each, or null when they are not known) still rest (exported for tests). Quotes that meet none of them go
 * up first, in ladder order; the ones that would meet one go up after. The matching engine's self-trade prevention takes
 * a standing quote off the book, unfilled, when a new quote of the same account meets it. So when the price has jumped
 * (a `move` on the book a follower is quoted around), the first new bid used to expire every old ask under it while no
 * new ask was up yet, and for that moment the book had no asks at all (failure it prevents: J-derivatives-06 #1 on
 * branch run 42411089854, the long's market buy found no ask after J-derivatives-04 put the TEST price back, and on the
 * local stack J-derivatives-04 #1's market buy left the book unfilled at 21:55:45 UTC, 7 Nov, between the maker's first
 * new bid and its first new ask). With the side that meets nothing up first, each side always has a quote resting.
 */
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

/**
 * The ids of resting quotes (open orders with `id`, `side` and a decimal `price`) that the new `ladder` would meet: a
 * sell at or under its best bid, or a buy at or over its best ask. A post-only quote that meets one is refused.
 */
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

/**
 * Whether the taker crosses `symbol` on loop cycle `cycle` (from 1): every third cycle, the markets taking turns by
 * the parity of their symbol's length, so each market trades every sixth cycle. The first crossing is on cycle 1 for
 * the even-length symbols, BTC/USDT among them (failure it prevents:
 * the first BTC/USDT trade came on cycle 6, about a minute after the maker started, and the journeys run waited for it).
 */
export function crossesOn(cycle, symbol) {
  if (cycle % 3 !== 1) return false;
  return (Math.floor(cycle / 3) + symbol.length) % 2 === 0;
}

// ── Funding (reuses local:fund: real svc-ledger deposit, LOCAL-TEST- rail ref) ─

/** One `local:fund` transfer: a real svc-ledger deposit through `local-test-stack.mjs fund`. */
function fundThroughStack(userId, asset, amount, ref) {
  return spawnSync(process.execPath, [STACK_SCRIPT, 'fund', userId, asset, amount, '--ref', ref], { encoding: 'utf8' });
}

/**
 * Top up `who` to FUND_TO / `divisor` in each asset with less than half of that free, one transfer at a time. A stop request ends it before the next transfer
 * (failure it prevents, #8312: a SIGTERM during start-up funding waited for all ten transfers, about 35 s, because the
 * blocking `fund` call never looked at the stop). The signal handler runs between transfers, so a stop costs at most
 * the one transfer already under way.
 */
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
    // The rail ref repeats within the hour, so a second top-up is a ledger no-op: say so instead of "funded".
    const after = await client.http('GET', '/api/v1/account/balance');
    const nowFree = toScaledFloor(after.json?.balances?.[asset]?.free ?? '0');
    if (nowFree > free)
      log(`funded ${who} ${fromScaled(target)} ${asset} through the real ledger (TEST FUNDS, rail ref LOCAL-TEST-${ref})`);
    else log(`top-up for ${who} ${asset} already booked this hour (rail ref LOCAL-TEST-${ref}); nothing new credited`);
  }
}

// ── The loop ────────────────────────────────────────────────────────────────

/** Seconds between two cycles when no `--interval` is given. */
export const DEFAULT_INTERVAL_SECONDS = 8;
/**
 * The environment variable a long-lived stack sets to quote less often: `start` records it as `--interval`, so `ensure`
 * starts the same cadence again. The beta link sets it (tooling/beta/beta-host.mjs): there, nobody waits on a cycle, and
 * at 8 s the maker's orders kept the stack's services busy around the clock (project-state #3857). Journeys leave it unset.
 */
export const MARKET_INTERVAL_ENV = 'LOCAL_STACK_MARKET_INTERVAL';

/** `start`'s arguments as recorded: `--interval` from MARKET_INTERVAL_ENV when the command line names none (exported for tests). */
export function startArgs(rest, env = process.env) {
  const seconds = env[MARKET_INTERVAL_ENV];
  return seconds && !rest.includes('--interval') ? [...rest, '--interval', seconds] : rest;
}

/** How long the maker's log may stay quiet before `status` reads it STALE: two minutes past its own sleep between cycles. */
export function staleAfterMs(args = []) {
  const i = args.indexOf('--interval');
  const seconds = i >= 0 ? Number(args[i + 1]) : DEFAULT_INTERVAL_SECONDS;
  return STALE_AFTER_MS + 1000 * Math.max(0, (Number.isFinite(seconds) ? seconds : DEFAULT_INTERVAL_SECONDS) - DEFAULT_INTERVAL_SECONDS);
}

function parseArgs(argv) {
  const opts = {
    seed: '1013',
    // `still` and `hold` wait a few cycles for the running maker: on a stack that set it, those cycles are this long.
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
      // Failure it prevents: `pnpm local:market status` used to be `start status` and started a second copy.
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
  // svc-trade's own limits on one retime (services/svc-trade/src/spot/local-test-tape.ts).
  if (opts.bars * opts.perBar > 5000) die('--bars times --trades-per-bar must be at most 5000', 2);
  // One bar of slack: the window ends at the start of the current bucket, not at now, so a full 31 days would start
  // just past svc-trade's 31-day limit.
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
  /** The top TEST margin tier the maker accepts per perp, read again on a later quote while the tiers were unreadable. */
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
    /* fresh walk */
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
    // Steps are saved per market symbol (below), so each market resumes its own count. A follower's own walk is only
    // its fallback, used when its leader is not quoted in this run: it resumes at its leader's saved step, where that
    // book last stood, and its own count is never saved.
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
  /** When each market's newest crossing was placed (ms), for `missedMinute`. */
  const crossedAt = new Map();
  /** The maker's resting quote ids per market, from the cycle before. */
  const quoted = new Map();
  /** The maker's resting quotes per market from the cycle before, with their sides and prices (`placingOrder`). */
  const standingQuotes = new Map();
  /** The `move` shift each walked market was last quoted at, so a changed shift is quoted as a clean jump. */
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
          // `GTC-TAKE` is a `move`'s jump: the new ladder trades through whatever rests in its path, as a real jump would.
          ...(tif === 'IOC'
            ? { timeInForce: 'IOC' }
            : tif === 'GTC-TAKE'
              ? { timeInForce: 'GTC' }
              : { timeInForce: 'GTC', postOnly: true }),
          clientOrderId: `LTEST-${runId}-${(counter += 1)}`,
        });

  /** When the stack was first found not active in a row of cycles (`stackNotActive`), or null while it is. */
  let inactiveSince = null;
  while (!STOP.requested) {
    cycle += 1;
    /** This cycle's mid per market, so a follower whose leader's book cannot be read uses the leader's walk. */
    const mids = new Map();
    // Taken before the shift and hold files are read, so the record's `startedAt` never postdates what this cycle read.
    const readAt = Date.now();
    const shifts = readShifts(p);
    // Only holds still in force; one past HOLD_MAX_MS is quoted again from this cycle.
    const asked = readHolds(p);
    const cycleAt = Date.now();
    const holds = new Map([...asked].filter(([k]) => !quotesThisCycle(k, asked, cycleAt)));
    // Named apart from the per-market `still` set of standing quotes below (CI review on #7969: one name shadowed the other).
    const stillCycle = stillThisCycle(readStill(p), cycleAt);
    /** What this cycle did to each market, written once the cycle has gone through every market (`cycleFile`). */
    const done = {};
    if (holds.size > 0) {
      // Written before this cycle quotes anything: a held market is passed by from here, so `hold` can return.
      const startedAt = Date.now();
      fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(p.heldFile, JSON.stringify(Object.fromEntries([...holds.keys()].map((k) => [k, startedAt]))), { mode: 0o600 });
    }
    /** The market being quoted, so a cycle the stack's guard stops part-way can be taken over cleanly next time. */
    let current = null;
    try {
      for (const { market: m, leader } of order) {
        if (!quotesThisCycle(m.symbol, holds, cycleAt)) {
          // Its leader's book stands still too, so a follower quoted round it stays where it was.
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
          // A `move` shift applies to a walked market; a follower is quoted round its leader's book, so it moves with it.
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
        // The new ladder goes up before the old one comes down, so the book never stands empty between two quotes
        // (failure it prevents: a person's market buy landing in that gap was refused for want of a reference price).
        // The first cycle takes over whatever an earlier run left resting the same way; if that cannot be read, it clears
        // them first, as before. Of those, it takes down first only the quotes the new ladder would meet: that run may
        // have quoted a price this one does not (a `move` it died before jumping back from), and this run's post-only
        // quotes on that side would be refused, so the stale side came down with nothing behind it (failure it prevents:
        // svc-trade's restart in J-derivatives-02 #2 ended the market, the restarted one quoted 65,296 bids into the dead
        // run's 64,610 asks left from J-copy-bots-otc-19's move, every bid was refused, and with no bid the perpetual had
        // no mark for #5 and #6, #7110). The rest stay up until the new ladder is up, so the book is never empty.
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
        // A `move` is a jump: the old ladder comes down before the new one goes up. Overlapped, the old bids and the new
        // asks would stand together and the book's mid would sit halfway, a price the jump never quoted (failure it
        // prevents: a grid bot read that mid as in range and bought levels the market then left behind). The jump's quotes
        // may take: post-only, they were refused by any order resting in the path and the price never got there.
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
        /** A shift this cycle quotes for the first time, logged once its quotes are up (`shiftQuoted`). */
        const newShift = shift !== undefined && quotedShift.get(m.symbol) !== shift;
        if (shift !== undefined) quotedShift.set(m.symbol, shift);
        const ids = [];
        /** The quotes that rest, at the price each went in at (a band-refused one at the band's edge). */
        const resting = [];
        let refused = null;
        /** Those of last cycle's quotes not yet taken down, so the new ladder goes up without emptying a side. */
        const still = new Set(previous ?? []);
        const standing = (standingQuotes.get(m.symbol) ?? []).filter((q) => still.has(q.id));
        /** This cycle's resting quotes with their ids, for the next cycle's `placingOrder`. */
        const placed = [];
        for (const q of placingOrder(ladder, standing)) {
          // A new post-only quote can meet one of the maker's own old quotes when the walk jumps; it is refused and
          // that level is quoted again next cycle.
          let quote = q;
          let r = await place(maker, m, q.side, q.price, q.amount, jump ? 'GTC-TAKE' : 'GTC');
          // A quote the price band refused goes in at the band's edge instead, so a side the band shut can come back.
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
            // A post-only quote that would take is answered 201 but not open: it does not rest. A jump's quote may fill.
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
        // An old quote whose cancel did not go through stays on the list, so the next cycle cancels it again (a 404 or
        // 409 means it is already gone: filled or cancelled).
        const stale = [];
        for (const id of previous ?? []) {
          const r = m.swap
            ? await maker.http('DELETE', `/api/v1/futures/orders/${encodeURIComponent(id)}`)
            : await maker.http('DELETE', `/api/v1/orders/${encodeURIComponent(id)}?symbol=${encodeURIComponent(m.symbol)}`);
          if (r.status >= 300 && r.status !== 404 && r.status !== 409) stale.push(id);
        }
        quoted.set(m.symbol, [...ids, ...stale]);
        // A stale quote whose cancel failed keeps its side and price, so the next ladder still goes up around it.
        const kept = new Set(stale);
        standingQuotes.set(m.symbol, [...placed, ...standing.filter((q) => kept.has(q.id))]);
        const rested = resting.length;
        log(
          `${m.symbol} TEST PRICE mid ${fromScaled(mid)} ${m.quote}${stillCycle ? ' (still)' : ''}: ${rested}/${ladder.length} quotes resting${refused ? `; last refusal ${refused}` : ''}`,
        );
        if (newShift) log(`${m.symbol} TEST PRICE shift ${shift} bps quoted`);
        done[m.symbol] = { held: false, resting: rested, ladder: ladder.length, shiftBps: shift === undefined ? null : String(shift) };
        if (takerCrosses({ still: stillCycle, cross: cfg.cross, rested, cycle, symbol: m.symbol, lastCrossMs: crossedAt.get(m.symbol) })) {
          // Alternate per market (failure it prevents: every symbol here has the same name length, so a
          // side picked from cycle and name parity was always "buy", drained the taker's quote asset, and
          // every crossing then failed with 400 ledger.insufficient_funds).
          const n = (crossings.get(m.symbol) ?? 0) + 1;
          // Top the taker up through the real ledger if either leg is under half its target.
          await ensureFunds(taker, 'taker', [m.base, m.quote], 10).catch((err) => log(`taker top-up failed: ${err.message}`));
          // Three legs (`crossingLegs`): this turn's side at level 0, the other side at level 0, this turn's side again at
          // level 1, so each traded minute's bar opens strictly inside its own range and a position entered at its open
          // can reach both a stop loss and a take profit (J-algo-dev-05 #3). Each leg reads the book's top just before it,
          // so it meets only the maker's own quote at that level; a leg that can't is skipped.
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
            // Counted only once placed, as the side placed: buys and sells still alternate.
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
      // Every write first checks that the stack's services are up (`assertActiveLocalStack`), so while one restarts
      // (svc-trade in J-derivatives-02 #2) the check refuses. That refusal stops this cycle and writes nothing; it used to
      // end the process, and the market started again cold (`local:market ensure`), quoting into the dead run's ladder
      // with nothing behind it (#7110). The market part-way through comes back by takeover next cycle, so a quote this
      // cycle placed and did not record still comes down. A stack still not active after STACK_INACTIVE_LIMIT_MS ends
      // the market, as before.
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

// ── TEST tape history (past candles on a fresh stack) ───────────────────────
// Failure it prevents: a wiped stack has no past trades, so a chart asking for 200 fifteen-minute bars shows nothing
// and the chart journeys fail on the stack, not on the app. `history` makes real TEST trades now, through the same
// front door and ledger as the loop (maker post-only, taker IOC at the same price, both labelled LTEST-TAPE-), then
// asks svc-trade's LOCAL TEST route to spread their times back over past buckets
// (services/svc-trade/src/spot/local-test-tape.ts). Only the fill times move. svc-trade refuses unless every fill on
// the market is a tape trade, so this runs on a fresh market before the loop trades, and skips any market that
// already has trades.

export const TAPE_CLIENT_PREFIX = 'LTEST-TAPE-';
export const TAPE_RETIME_ROUTE = '/internal/local-test/tape-retime';
/**
 * Requests a second `history` sends at most: at most 2400 a minute, under half of Edge's local budget of 6000 a minute
 * per address (local-stack-services/edge.mjs, EDGE_RATE_LIMIT_MAX), so history never ends waiting for the window
 * (historyBudgetWait) and the market maker after it starts on a fresh half. Three lanes of two markets
 * (HISTORY_MARKETS_PER_REQUEST) send 2520 requests; at 14 a second, the old cap, they would wait on it.
 */
export const HISTORY_REQUESTS_PER_SECOND = 40;
/**
 * Edge's local budget window (local-stack-services/edge.mjs, EDGE_RATE_LIMIT_WINDOW_MS). When Edge did not say what is
 * left of its budget, `history` ends by waiting out the rest of one window after its last request (failure it prevents:
 * run 552 on main, the first journey on a shard right after `history` was refused edge.rate_limited once the step
 * stopped ending with an 80-second wait for the first market maker trade).
 */
export const HISTORY_EDGE_WINDOW_MS = 60_000;

/**
 * How long `history` waits at the end so whatever runs next on the same address has at least half of Edge's budget.
 * Edge counts in fixed windows and says on each reply how much of this window is left and when it ends
 * (x-ratelimit-remaining, x-ratelimit-reset in seconds); `budget` is the latest reading (laterEdgeBudget). Half or
 * more left: no wait (run 40873067394 waited 59 s here with most of the budget unspent). Less, or headers missing:
 * wait for the window to end, and with no headers the whole window after the last request, as before.
 */
export function historyBudgetWait({ budget, lastEdgeAt, nowMs, windowMs = HISTORY_EDGE_WINDOW_MS }) {
  if (budget) {
    if (budget.remaining * 2 >= budget.limit) return 0;
    return Math.max(0, budget.endsAt - nowMs);
  }
  if (lastEdgeAt === 0) return 0;
  return Math.max(0, windowMs - (nowMs - lastEdgeAt));
}

/**
 * Edge's budget as one reply's headers state it, or null when they are missing or not whole numbers (a missing header
 * reads null, which Number() would turn into 0).
 */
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

/**
 * The reading that describes the most Edge has counted: replies from lanes side by side can arrive out of order, so
 * within one window the lowest remaining wins, and a reading from a later window replaces one from an earlier window.
 * The reset is whole seconds, so window ends within a second and a half of each other are the same window.
 */
export function laterEdgeBudget(prev, next) {
  if (!next) return prev;
  if (!prev || next.endsAt > prev.endsAt + 1500) return next;
  if (prev.endsAt > next.endsAt + 1500) return prev;
  return next.remaining < prev.remaining ? next : prev;
}
/**
 * Markets per `history` batch request, so the markets run in that many lanes side by side. Fewer requests leave Edge's
 * budget room, more lanes keep svc-trade busy. On a 4-core machine (26 Oct), six markets took 6.1 minutes at one
 * request per order, 7.7 in one request for all six, and 4.7 at three per request in two lanes. svc-trade places a
 * batch's items one after another, so a lane waits on each of its markets in turn: on main run 2708 (9 Nov, shard 22)
 * two lanes of three took 173 s for 1680 requests, about 10 a second, with 5954 of Edge's 6000 left, so svc-trade's
 * time per order, not Edge, set the pace. Two per request made three lanes then. One per request now (project-state#4535):
 * the build job's seed on main run 47777313017 (7 Dec 2026) wrote the journeys' four markets in two lanes of two, 1680
 * requests in 236 s (about 7 a second, 5797 of Edge's 6000 left), 4 of the seed's 7 minutes, on the path of every main
 * journeys run, so of every break's closing run. A lane per market keeps each market's own trades in the same order and
 * waits on no other market's orders. Edge's budget no longer binds the lane count: HISTORY_REQUESTS_PER_SECOND holds
 * every lane together to 2400 a minute (six markets alone send 5040 over at least two minutes).
 */
export const HISTORY_MARKETS_PER_REQUEST = 1;

/**
 * The waits before each new try of a tape trade a service refused as unavailable (failure it prevents: on 10 Nov,
 * a few seconds' stall on a CI runner made svc-identity answer svc-trade's operation check after its 3 s limit
 * (`authority.unavailable`), or Edge's check of matching after its 5 s limit (`edge.venue_halt_unavailable`). The writer
 * stopped that market at its first refusal, so the market came up short and the journeys shard's setup failed before any
 * journey ran: shard 11 of main's run 42745917050, and shard 22 of run 42760091859 on both attempts).
 */
export const TAPE_RETRY_WAITS_MS = [2000, 5000, 10000];

/**
 * Whether a refused tape order is worth another try: a service answered that it, or a service it asks, was unavailable,
 * or the request got a 5xx or no result. A refusal about the order itself (a price band, funds, a rule) is not, and stops
 * the market as before.
 */
export function transientTapeRefusal(reason) {
  return /unavailable|\bHTTP 5\d\d\b|^no result|^unknown\b/i.test(String(reason ?? ''));
}

/**
 * Where `trades` tape trades go, `perBar` to a bar of `stepMs`: evenly spaced, the last one in the newest closed bar,
 * which ends where the current bucket starts.
 */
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
    /* non-JSON */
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
  // Spot books only: the tape route and the candles it feeds are spot (svc-trade spot/local-test-tape.ts).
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
    /* fresh walk */
  }
  const steps = { ...(saved.seed === opts.seed ? saved.steps : {}) };
  const runId = crypto.randomBytes(3).toString('hex');
  let counter = 0;
  // Edge allows each address a fixed budget of requests a minute, and every market here shares 127.0.0.1 (failure it
  // prevents: five markets at full speed ran into edge.rate_limited after about 200 trades each, and the market maker
  // that started next could not even sign in). So requests go out at most HISTORY_REQUESTS_PER_SECOND, and a 429 waits for
  // the time Edge names, then sends the same request again: the same client ids, so svc-trade returns the same orders.
  let nextSlot = 0;
  let lastEdgeAt = 0;
  let budget = null;
  // Every Edge reply counts against the same address's budget (sign-in, cancels and tape reads too), so every reply
  // refreshes the reading and the time of the last request.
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
  /** One request with one order per market, through svc-trade's batch door (each item the single-order path). */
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
  /** Each batch item's result, or the whole request's refusal for every item when the request itself was refused. */
  const resultsOf = (r, n) =>
    r.status === 200 && Array.isArray(r.json?.results) && r.json.results.length === n
      ? r.json.results
      : Array.from({ length: n }, () => ({ status: 'refused', error: { message: refusal(r) } }));
  const wantTrades = opts.bars * opts.perBar;

  // Which markets still need history: only a fresh market gets it.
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

  // Trade n of a few markets goes in one maker request and one taker request (failure it prevents: one request per
  // order, 2 x 420 orders on each of six markets, kept the history waiting on Edge's budget for six minutes). Markets
  // are independent books, so each still gets the same trades, prices and order as one market at a time: the maker's
  // post-only order, then the taker's immediate-or-cancel order at the same price. svc-trade places a batch's items one
  // after another, so the markets are split into lanes of HISTORY_MARKETS_PER_REQUEST that run side by side (all six in
  // one request took longer than one request per order).
  /** Stops one market, and takes any tape order of its own off the book, so the market maker never meets one. */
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
    // Trade n, tried again at the same level and side for each market a service refused as unavailable, after that
    // market's tape orders are taken off the book (an `unknown` outcome may have rested after all).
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
  /** One try of trade n on each market given: the maker's order, then the taker's. Resolves the markets that failed. */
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
      // A taker order that was accepted but filled short is about the book, not a stall: it stops the market.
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
        // A request that failed outright (no answer) stops this lane's markets, and takes their tape orders off the book;
        // what each one made is still moved below.
        log(`TEST tape history stopped for ${lane.map((b) => b.m.symbol).join(', ')}: ${err.message}`);
        for (const b of lane) if (b.writing) await stopMarket(b);
      }
    }),
  );

  /** One market's trades moved into the past. Resolves true when every bar was written and moved. */
  const retime = async (b) => {
    if (!b.walk) return b.done;
    steps[b.m.symbol] = b.walk.steps;
    if (b.made === 0) return false;
    const window = tapeWindow({ nowMs: Date.now(), trades: b.made, stepMs, perBar: opts.perBar });
    // One retime at a time: each is a serializable transaction over the shared fills table, and two at once can make
    // one of them fail (Postgres 40001).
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

// ── The TEST perpetual ──────────────────────────────────────────────────────

/** Leverage the maker quotes the TEST perpetual at: inside the TEST listing's own cap (fixture leverageCap 5). */
export const FUTURES_QUOTE_LEVERAGE = '5';
const LIVE_FUTURES = new Set(['pending', 'held', 'submitting', 'open', 'submit_unknown']);

/**
 * A futures order goes through the futures book (POST /api/v1/futures/orders) and answers to the doors a person's
 * does: a proved email and the identity tier the TEST eligibility rules name (no agreement or quiz gates an open since
 * owner decision 2026-10-27). The maker still acknowledges the ADL notice, which the ADL last-resort pass reads.
 * Hedge mode, so the maker's bids and asks can rest at once. Each step logs what it got; a refusal stays visible, and
 * the quotes then refuse with the same code.
 *
 * The maker's quotes are most of the TEST book's depth, so they sit in the top margin tier of the stack's TEST ladder,
 * and an order that crosses into a higher tier must name it (`confirmTier`, svc-trade `risk-tier-confirm.ts`): the
 * maker accepts the top published tier of each perp (`topMarginTier`).
 */
async function prepareFuturesMaker(maker) {
  const say = (what, r, ok) => log(`maker ${what}: ${ok ? 'ok' : `HTTP ${r.status} ${r.text.slice(0, 160)}`}`);
  const mode = await maker.http('PUT', '/api/v1/futures/position-mode', { mode: 'hedge', clientModeId: 'LTEST-maker-position-mode-hedge' });
  say('position mode hedge', mode, mode.status === 200);
  const adl = await maker.http('POST', '/api/v1/futures/adl-disclosure/ack', {});
  say('ADL notice acknowledged', adl, adl.status === 200);
}

/**
 * The top margin tier the TEST ladder publishes for one perp, which the maker accepts for its quotes; 0 while the tiers
 * cannot be read (unpublished, or the read failed), and the quotes then refuse with the service's own code.
 */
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

/** The maker's live opening quotes on one futures market, or null when they cannot be read. */
async function openFuturesQuoteIds(maker, m) {
  const r = await maker.http('GET', `/api/v1/futures/orders?scope=open&limit=100&symbol=${encodeURIComponent(m.symbol)}`);
  return r.status === 200 && Array.isArray(r.json) ? r.json.filter((o) => !o.reduceOnly).map((o) => o.orderId) : null;
}

// ── Process control ─────────────────────────────────────────────────────────

export const STALE_AFTER_MS = 2 * 60 * 1000;
/** The maker's record in the stack's one process record (local-test-facts.mjs `stackRecords`, under `MAKER_RECORD`). */
function readRecord(p) {
  const rec = stackRecords(p.stateDir)[MAKER_RECORD];
  return Number.isInteger(rec?.pid) ? rec : null;
}
const forgetRecord = (p) => writeStackRecord(p.stateDir, MAKER_RECORD, null);
function runningPid(p) {
  const rec = readRecord(p);
  if (!rec) return null;
  // Older records stored options only; they may identify this checkout, never a basename match in another checkout.
  const argv = rec.argv ?? [process.execPath, SCRIPT, '__run', ...(rec.args ?? [])];
  return processRecordMatches({ ...rec, argv }, readProcessIdentity(rec.pid)) ? rec.pid : null;
}

/**
 * Which markets the newest maker run in `logText` has announced but not yet quoted: each market it named before its
 * first cycle ("<symbol>: TEST PRICE reference ..." or "<symbol>: quoted around ...") until a "<symbol> TEST PRICE mid
 * ...: <n>/<m> quotes resting" line with n above zero. `announced` is empty until that run has named its markets.
 *
 * `start` returns a few seconds after it spawns the maker, before the first cycle has quoted every book (it funds the
 * maker and quotes the perpetual last). So a journey that runs straight after a maker restart can meet an empty book.
 * Failure it prevents: J-copy-bots-otc-14 #7 stopped and started the maker, and J-derivatives-03 #1, next in the same
 * shard, found no TEST perpetual quotes for its market long (main run 42373885351, #1 to #6 red).
 */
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

/**
 * Whether the maker's log (`logText`) says `symbol`'s TEST PRICE shift of `bps` basis points was quoted at or after
 * `since` (a Date): the line "<symbol> TEST PRICE shift <bps> bps quoted", which the loop writes once that cycle's
 * quotes are up (exported for tests). A `move` takes effect only from the maker's next cycle, and it shifts the maker's
 * own walk, not the book a journey last read. So a journey that reads the book straight after a `move` can read the
 * shift before it, and aim its next move from the wrong price (failure it prevents: J-derivatives-04 #2 read the book
 * while #2's stop half's -0.30% was still quoted, aimed 30 bps past the liquidation price from it, landed about 21 bps
 * short of that price and no liquidation could start; local TEST stack, 7 Nov 22:12 UTC, and main run 42419522734).
 */
export function shiftQuoted(logText, symbol, bps, since) {
  const want = `[TEST MARKET] ${symbol} TEST PRICE shift ${BigInt(bps)} bps quoted`;
  for (const line of String(logText ?? '').split('\n')) {
    if (!line.endsWith(want)) continue;
    const at = Date.parse(line.slice(0, line.indexOf(' ')));
    if (Number.isFinite(at) && at >= since.getTime()) return true;
  }
  return false;
}

/** `shiftQuoted` on the running maker's own log; false when there is no log to read. */
export function makerShiftQuoted(symbol, bps, since, { home = os.homedir() } = {}) {
  try {
    return shiftQuoted(fs.readFileSync(stackPaths(home).log, 'utf8'), symbol, bps, since);
  } catch {
    return false;
  }
}

/** `unquotedMarkets` of the running maker's own log; `announced` is empty when there is no log to read. */
export function makerUnquoted({ home = os.homedir() } = {}) {
  try {
    return unquotedMarkets(fs.readFileSync(stackPaths(home).log, 'utf8'));
  } catch {
    return { announced: [], waiting: [] };
  }
}

/**
 * The maker's status on a custody-off stack that never ran it: off by design, since our own order book is off (the
 * launch build's switch), so no TEST maker quotes there (CUSTODY_ON_ONLY). J-home-ia-11 #1 reads this exact row.
 */
export const MARKET_OFF_CUSTODY_OFF = 'off (custody off: our own order book is off, so its TEST market maker does not run)';

/**
 * What `status` and `local:stack status` show. The pid file is the record of "it should be running": start writes
 * it, only an explicit `stop` removes it. So a record whose process is gone means it died on its own.
 *   state: 'ok' | 'stale' (alive, but no log line for 2 minutes past its interval) | 'down' (should run, does not) | 'off' (never started or stopped, or a custody-off stack, MARKET_OFF_CUSTODY_OFF)
 */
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
    /* no log yet */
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

/** One start at a time (failure it prevents: two copies quoting over each other). Stale if its holder is gone or it is over a minute old. */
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
        /* holder gone or lock unreadable */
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
    const kernelStart = readKernelStart(child.pid) ?? undefined; // held to it exactly on Linux (#7488)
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

/** The commands that quote, trade, fund or write tape history: custody-on only. */
export const CUSTODY_ON_ONLY = new Set(['start', '__run', 'ensure', 'check', 'history']);
export const CUSTODY_OFF_MARKET =
  "this stack runs LEDGER_CUSTODY_LAYER off, as the launch build will, and INTAFACED's own order book (all this tool " +
  'quotes, trades and charts) is off with custody off; its funding would be customer money in our ledger. Nothing was ' +
  'funded, placed or written. Start the stack with LOCAL_STACK_CUSTODY_LAYER=on for the journeys marked Later: custody.';

async function main() {
  const [cmd = 'start', ...rest] = process.argv.slice(2);
  // `move` takes two positionals (symbol, percent) before any option; `hold` and `release` take one (symbol).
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
  // Custody off (OWNER 226, OWNER 288): the TEST market maker serves only INTAFACED's own order book, which is off with
  // custody off (project-state product/fable-money-2026-11-10/changes/b2-reconcile-and-freeze.md, change 5: its fills
  // settle through a customer-balance post the ledger refuses), and it is funded by deposits to its two accounts in our
  // ledger. So on such a stack nothing that quotes, trades, funds or writes its history runs; each says so and exits 0,
  // so the stack's setup goes on. Launch journeys trade at the TEST venue instead.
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
    // Failure it prevents: a foreground run cancels and re-places the same account's orders as the background copy.
    if (runningPid(p)) die(`the background test market is running (pid ${runningPid(p)}); stop it first (pnpm local:market stop)`);
    process.exit(await runLoop({ ...opts, ...(cmd === 'check' ? { seconds: 2 } : {}) }, os.homedir()));
  }
  if (cmd === 'history') process.exit(await runHistory(opts, os.homedir()));
  if (cmd === 'unshift') {
    // Every `move` cleared at once, so a journey file that moved a price and stopped part-way leaves no shift for the
    // next file (journey.mjs, worldBetweenFiles). The running loop quotes the walk again from its next cycle.
    // A hold goes too, so a journey that held a market and stopped part-way leaves it quoting for the next file.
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
    // Already so in the running maker's newest cycle: the request is renewed (or stays cleared) with nothing to wait for.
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
    // A cycle part-way through may still be quoting it; the hold is in force once a cycle that started after it.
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
