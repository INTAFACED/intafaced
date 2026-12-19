/**
 * Direction B's live feel, demo only: a seeded price walk, a book and a tape drawn around it.
 * Ticks are gathered and handed to the world once per animation frame, so React draws at most once a frame.
 * Nothing here reaches a venue. Figures are display figures; every money step goes through the review host.
 */
import { useSyncExternalStore } from 'react';
import { getWorld, type Coin } from '../box/store';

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

export const num = (v: string | null | undefined) => (v == null || v === '' ? NaN : Number(v));

type Tape = { at: number; price: number; size: number; side: 'buy' | 'sell' };
type CoinLive = { open: number; last: number; first: number; high: number; low: number; dir: 1 | -1 | 0; tape: Tape[] };

const live = new Map<string, CoinLive>();
let tick = 0;
const listeners = new Set<() => void>();
const emit = () => {
  tick += 1;
  for (const l of listeners) l();
};
export const useTick = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => tick,
  );
export const liveOf = (coin: string) => live.get(coin);

const rnd = seeded(20261219);
const VOL: Record<string, number> = { BTC: 0.00016, ETH: 0.00022, SOL: 0.0004, HYPE: 0.0005 };
const decimals = (price: number) => (price >= 1000 ? 1 : price >= 100 ? 2 : price >= 1 ? 3 : 5);
export const stepOf = (price: number) => (price >= 10000 ? 1 : price >= 1000 ? 0.1 : price >= 100 ? 0.01 : price >= 1 ? 0.001 : 0.00001);
const round = (p: number) => Number(p.toFixed(decimals(p)));

let pending: Record<string, { last: string; changePct: string }> = {};
let frame = 0;
function flush() {
  frame = 0;
  const detail = pending;
  pending = {};
  window.dispatchEvent(new CustomEvent('player:prices', { detail }));
  emit();
}

function step(c: Coin) {
  let s = live.get(c.coin);
  const last = num(c.last);
  if (!Number.isFinite(last)) return;
  if (!s) {
    const change = num(c.change);
    const open = Number.isFinite(change) ? last / (1 + change) : last;
    const r = dayRange[c.coin];
    const hi = r && Number.isFinite(r.high) ? r.high : Math.max(last, open);
    const lo = r && Number.isFinite(r.low) ? r.low : Math.min(last, open);
    s = { open, last, first: last, high: Math.max(hi, last), low: Math.min(lo, last), dir: 0, tape: [] };
    live.set(c.coin, s);
  }
  if (rnd() > 0.62) return;
  const vol = VOL[c.coin] ?? 0.0006;
  const pull = (s.first - s.last) / s.first / 40;
  const move = (rnd() - 0.5) * 2 * vol + pull;
  const next = round(s.last * (1 + move));
  if (next === s.last) return;
  s.dir = next > s.last ? 1 : -1;
  s.last = next;
  s.high = Math.max(s.high, next);
  s.low = Math.min(s.low, next);
  const n = 1 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const notional = 200 + rnd() ** 3 * 40000;
    s.tape.unshift({ at: performance.now(), price: next, size: notional / next, side: rnd() > 0.5 ? 'buy' : 'sell' });
  }
  s.tape.length = Math.min(s.tape.length, 60);
  const sym = c.perp ?? c.spot ?? '';
  pending[sym] = { last: String(next), changePct: ((next - s.open) / s.open).toFixed(6) };
}

const dayRange: Record<string, { high: number; low: number }> = {};
let started = false;
export function startLive() {
  if (started || typeof window === 'undefined') return;
  if (!(window as { __demoWorld?: boolean }).__demoWorld) return;
  started = true;
  void fetch('/api/v1/venue/tickers')
    .then((r) => r.json())
    .then((j: { value?: Record<string, { high?: string; low?: string }> }) => {
      for (const [sym, t] of Object.entries(j.value ?? {})) dayRange[sym.split('-')[0]!] ??= { high: num(t.high), low: num(t.low) };
      for (const [coin, s] of live) {
        const r = dayRange[coin];
        if (r && Number.isFinite(r.high)) {
          s.high = Math.max(s.high, r.high);
          s.low = Math.min(s.low, r.low);
        }
      }
    })
    .catch(() => {});
  const run = () => {
    const w = getWorld();
    if (w.ready && !document.hidden) {
      for (const c of w.coins.slice(0, 12)) step(c);
      if (Object.keys(pending).length && !frame) frame = requestAnimationFrame(flush);
    }
  };
  setInterval(run, 240);
}

/** A demo book drawn around the live price: sizes drift with a seed, never claimed as a venue's book. */
export function bookOf(coin: string, levels: number) {
  const s = live.get(coin);
  const c = getWorld().coins.find((x) => x.coin === coin);
  const mid = s?.last ?? num(c?.last);
  if (!Number.isFinite(mid)) return null;
  const step = stepOf(mid) * (mid > 10000 ? 1 : 1);
  const r = seeded(Math.floor(mid / step) ^ (tick >> 2));
  const half = step / 2;
  const bestBid = Math.floor((mid - half) / step) * step;
  const bestAsk = bestBid + step;
  const scale = 60000 / mid;
  const side = (from: number, dir: 1 | -1) => {
    let total = 0;
    return Array.from({ length: levels }, (_, i) => {
      const size = scale * (0.05 + r() ** 2 * 1.6 + (i > 3 && r() > 0.86 ? 2.4 : 0));
      total += size;
      return { price: round(from + dir * i * step), size, total };
    });
  };
  return { mid, step, spread: bestAsk - bestBid, bids: side(bestBid, -1), asks: side(bestAsk, 1) };
}

/** Frame timing while the page runs: a probe for the recording, read through window.__frames. */
export function startFrameProbe() {
  const times: number[] = [];
  let last = 0;
  const loop = (t: number) => {
    if (last) times.push(t - last);
    if (times.length > 20000) times.shift();
    last = t;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  (window as { __frames?: unknown }).__frames = {
    reset: () => void (times.length = 0),
    read: () => {
      const s = [...times].sort((a, b) => a - b);
      const p = (q: number) => s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0;
      const budget = s.length ? s[Math.floor(s.length / 2)]! : 16.7;
      return {
        frames: s.length,
        median: +p(0.5).toFixed(2),
        p95: +p(0.95).toFixed(2),
        p99: +p(0.99).toFixed(2),
        dropped: times.filter((x) => x > budget * 1.5).length,
      };
    },
  };
}
