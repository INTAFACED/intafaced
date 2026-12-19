/**
 * Direction A's demo ticker. Demo only: a seeded walk moves the demo world's prices so the desk, the book, the tape
 * and P&L can be judged while they move. It never runs outside the demo world (window.__demoWorld) and sends nothing.
 *
 * Money stays in scaled bigint (floor 2). Numbers appear only as screen geometry (chart pixels, depth-bar widths).
 */
import { useSyncExternalStore } from 'react';
import { dec, str, SCALE, type Scaled } from '../../data/decimal';
import { getWorld } from '../box/store';

const demoWorld = () => typeof window !== 'undefined' && Boolean((window as { __demoWorld?: boolean }).__demoWorld);

/** Tick size per coin, as the venue's price grid. */
const TICK: Record<string, string> = {
  BTC: '1',
  ETH: '0.1',
  SOL: '0.01',
  HYPE: '0.001',
  LINK: '0.001',
  AVAX: '0.01',
  DOGE: '0.00001',
  PURR: '0.0001',
};
export const tickOf = (coin: string): Scaled => dec(TICK[coin] ?? '0.0001')!;

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = seeded(20261219);

export type Trade = { id: number; price: Scaled; lots: number; side: 'buy' | 'sell'; at: number };
type Market = { coin: string; symbol: string; last: Scaled; open: Scaled; drift: number; trades: Trade[]; flash: 1 | -1 | 0 };

const markets = new Map<string, Market>();
let version = 0;
const listeners = new Set<() => void>();
let tradeId = 0;
let lastTickAt = 0;

export const subscribeLive = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const useLive = () => useSyncExternalStore(subscribeLive, () => version);
export const liveOf = (coin: string) => markets.get(coin);
export const lastTick = () => lastTickAt;

const roundTo = (v: Scaled, tick: Scaled) => v - (v % tick);

let opens: Record<string, string> = {};
async function readOpens() {
  try {
    const r = await fetch('/api/v1/venue/tickers');
    const j = (await r.json()) as { value: Record<string, { open: string }> };
    opens = Object.fromEntries(Object.entries(j.value).map(([k, v]) => [k, v.open]));
  } catch {
    opens = {};
  }
}

function ensure() {
  for (const c of getWorld().coins) {
    if (markets.has(c.coin) || (!c.perp && !c.spot)) continue;
    const symbol = c.perp ?? c.spot!;
    const last = dec(c.last) ?? 0n;
    markets.set(c.coin, { coin: c.coin, symbol, last, open: dec(opens[symbol]) ?? last, drift: 0, trades: [], flash: 0 });
  }
}

let pending = false;
const changed = new Set<string>();
function flush() {
  pending = false;
  if (changed.size === 0) return;
  const detail: Record<string, { last: string; changePct: string }> = {};
  for (const coin of changed) {
    const m = markets.get(coin)!;
    const pct = m.open === 0n ? 0n : ((m.last - m.open) * SCALE) / m.open;
    detail[m.symbol] = { last: str(m.last), changePct: str(pct) };
  }
  changed.clear();
  version += 1;
  window.dispatchEvent(new CustomEvent('player:prices', { detail }));
  for (const l of listeners) l();
}

function step() {
  if (!getWorld().ready) return;
  ensure();
  const all = [...markets.values()];
  if (all.length === 0) return;
  // The two markets on screen most often move every step; the rest move now and then.
  const moving = all.filter((m) => m.coin === 'BTC' || m.coin === 'ETH' || rand() < 0.35);
  const now = Date.now();
  for (const m of moving) {
    const tick = tickOf(m.coin);
    m.drift = Math.max(-1, Math.min(1, m.drift * 0.9 + (rand() - 0.5) * 0.6));
    const ticksPerStep = m.coin === 'BTC' ? 4 : m.coin === 'ETH' ? 3 : 2;
    const move = Math.round((rand() - 0.5 + m.drift * 0.3) * ticksPerStep * 2);
    if (move === 0) continue;
    // Never more than 3% from where the demo world began, so the demo stays near its recorded prices.
    const next = roundTo(m.last + BigInt(move) * tick, tick);
    const start = m.open === 0n ? next : m.open;
    if (next * 100n > start * 103n || next * 100n < start * 95n) {
      m.drift = -m.drift;
      continue;
    }
    m.flash = next > m.last ? 1 : -1;
    m.last = next;
    const trades = 1 + Math.floor(rand() * 3);
    for (let i = 0; i < trades; i += 1) {
      m.trades.unshift({
        id: ++tradeId,
        price: m.last + BigInt(Math.round((rand() - 0.5) * 2)) * tick,
        lots: 1 + Math.floor(rand() ** 2.4 * 400),
        side: rand() < 0.5 + m.drift * 0.3 ? 'buy' : 'sell',
        at: now - i * 90,
      });
    }
    m.trades.length = Math.min(m.trades.length, 40);
    changed.add(m.coin);
  }
  lastTickAt = now;
  if (!pending && changed.size) {
    pending = true;
    requestAnimationFrame(flush);
  }
}

let started = false;
export function startLive() {
  if (started || !demoWorld()) return;
  started = true;
  void readOpens().then(() => {
    const timer = window.setInterval(step, 420);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) window.clearInterval(timer);
    });
  });
}

/* ------------------------------------------------------------------ the book */

export type Level = { price: Scaled; lots: number; total: number };
const hash = (a: bigint, salt: number) => {
  let h = Number(a % 2147483647n) ^ salt;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** A demo book around the demo price: lots are in thousandths of a coin for BTC, hundredths for others. */
export function bookOf(coin: string, levels: number): { asks: Level[]; bids: Level[]; mid: Scaled; spread: Scaled; lotScale: Scaled } {
  const m = markets.get(coin);
  const tick = tickOf(coin);
  const mid = m?.last ?? dec(getWorld().coins.find((c) => c.coin === coin)?.last) ?? 0n;
  const stepTicks = coin === 'BTC' ? 2n : 1n;
  const epoch = Math.floor(version / 3);
  const side = (dir: 1n | -1n, salt: number) => {
    let total = 0;
    return Array.from({ length: levels }, (_, i) => {
      const price = mid + dir * (BigInt(i) * stepTicks + (dir === 1n ? 1n : 0n)) * tick;
      const lots = Math.round(20 + hash(price, salt + (hash(price, 7) < 0.3 ? epoch : 0)) ** 2 * 900 + i * 14);
      total += lots;
      return { price, lots, total };
    });
  };
  const asks = side(1n, 11);
  const bids = side(-1n, 29);
  return { asks, bids, mid, spread: asks[0]!.price - bids[0]!.price, lotScale: coin === 'BTC' ? SCALE / 1000n : SCALE / 100n };
}

/** Lots as a coin amount string, for display through num.coin. */
export const lotsText = (lots: number, lotScale: Scaled) => str(BigInt(lots) * lotScale);

/* --------------------------------------------------------------- candles */

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
const candleCache = new Map<string, Candle[]>();
const candleWait = new Map<string, Promise<void>>();

export function candlesOf(coin: string): Candle[] | null {
  const live = markets.get(coin);
  const base = candleCache.get(coin);
  if (!base) {
    if (!candleWait.has(coin)) candleWait.set(coin, loadCandles(coin));
    return null;
  }
  if (!live || base.length === 0) return base;
  const lastPx = Number(str(live.last));
  const tail = base[base.length - 1]!;
  const now = { ...tail, c: lastPx, h: Math.max(tail.h, lastPx), l: Math.min(tail.l, lastPx) };
  return [...base.slice(0, -1), now];
}

async function loadCandles(coin: string) {
  const c = getWorld().coins.find((x) => x.coin === coin);
  const symbol = c?.perp ?? c?.spot;
  if (!symbol) return;
  try {
    const r = await fetch(`/api/v1/venue/candles?interval=1h&limit=240&symbol=${symbol}`);
    const j = (await r.json()) as {
      value: { openAt: string; openPrice: string; highPrice: string; lowPrice: string; closePrice: string; baseVolume: string }[];
    };
    const raw = j.value.map((k) => ({
      t: Date.parse(k.openAt),
      o: +k.openPrice,
      h: +k.highPrice,
      l: +k.lowPrice,
      c: +k.closePrice,
      v: +k.baseVolume,
    }));
    // The recorded candles end days before the demo's price; they are scaled to meet it, so the chart and the book agree.
    const lastPx = Number(c!.last);
    const end = raw.at(-1)?.c ?? lastPx;
    const k = end ? lastPx / end : 1;
    candleCache.set(
      coin,
      raw.map((x) => ({ ...x, o: x.o * k, h: x.h * k, l: x.l * k, c: x.c * k })),
    );
  } catch {
    candleCache.set(coin, []);
  }
  version += 1;
  for (const l of listeners) l();
}

/** Group 1 h candles into longer ones. */
export function grouped(list: Candle[], size: number): Candle[] {
  if (size <= 1) return list;
  const out: Candle[] = [];
  for (let i = 0; i < list.length; i += size) {
    const part = list.slice(i, i + size);
    out.push({
      t: part[0]!.t,
      o: part[0]!.o,
      c: part.at(-1)!.c,
      h: Math.max(...part.map((p) => p.h)),
      l: Math.min(...part.map((p) => p.l)),
      v: part.reduce((s, p) => s + p.v, 0),
    });
  }
  return out;
}

/* ------------------------------------------------------------ funding (demo) */

/** Demo funding and open interest: the demo venue reports neither, so these are demo-world values like the book. */
export function fundingOf(coin: string): { rate: string; oi: string } {
  const r = hash(BigInt(coin.charCodeAt(0) * 31 + (coin.charCodeAt(1) || 0)), 3);
  return {
    rate: str(BigInt(Math.round((r - 0.35) * 30)) * (SCALE / 1_000_000n)),
    oi: str(BigInt(Math.round(2_000_000 + r * 90_000_000)) * SCALE),
  };
}
export const nextFundingMs = (now: number) => 3_600_000 - (now % 3_600_000);
