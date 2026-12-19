/** Live figures for direction A, in scaled bigint. Everything here is demo-world arithmetic for display. */
import { add, dec, ratio, str, sub, times, toFixedString, SCALE, type Scaled } from '../../data/decimal';
import { num } from '../../data/figures';
import { getWorld, n, type Position } from '../box/store';
import { liveOf } from './live';

export const markOf = (coin: string): Scaled => liveOf(coin)?.last ?? n(getWorld().coins.find((c) => c.coin === coin)?.last);

export type LivePosition = Position & {
  mark: Scaled;
  pnl: Scaled;
  pnlPct: Scaled | null;
  value: Scaled;
  liq: Scaled | null;
  lev: number;
};

/** Estimated liquidation for a cross position at its leverage, with the venue's 50% maintenance share. */
const liqOf = (p: Position): Scaled | null => {
  const entry = n(p.entryPrice);
  const lev = BigInt(p.leverageBps);
  if (lev <= 0n || entry === 0n) return null;
  const move = (entry * 10_000n * 9n) / (lev * 10n); // 90% of the margin fraction
  return p.side === 'long' ? entry - move : entry + move;
};

export function livePositions(): LivePosition[] {
  return getWorld().positions.map((p) => {
    const mark = markOf(p.coin);
    const size = n(p.size);
    const diff = p.side === 'long' ? sub(mark, n(p.entryPrice)) : sub(n(p.entryPrice), mark);
    const pnl = times(diff, size);
    const margin = n(p.margin);
    return {
      ...p,
      mark,
      pnl,
      pnlPct: margin === 0n ? null : ratio(pnl, margin),
      value: times(mark, size),
      liq: liqOf(p),
      lev: p.leverageBps / 10_000,
    };
  });
}

export function account() {
  const w = getWorld();
  const pos = livePositions();
  const upnl = pos.reduce((s, p) => add(s, p.pnl), 0n);
  const used = pos.reduce((s, p) => add(s, n(p.margin)), 0n);
  const futuresFree = n(w.cash.futures);
  const equity = add(add(futuresFree, used), upnl);
  const notional = pos.reduce((s, p) => add(s, p.value), 0n);
  const maint = pos.reduce((s, p) => add(s, (p.value * 10_000n) / BigInt(Math.max(1, p.leverageBps)) / 2n), 0n);
  const ratioUsed = equity > 0n ? ratio(maint, equity) : null;
  const held = Object.entries(w.held).reduce((s, [coin, amount]) => add(s, times(markOf(coin), n(amount))), 0n);
  const spot = n(w.cash.spot);
  return {
    upnl,
    used,
    available: futuresFree,
    equity,
    notional,
    maint,
    marginRatio: ratioUsed,
    leverage: equity > 0n ? ratio(notional, equity) : null,
    spot,
    held,
    total: add(add(spot, held), equity),
  };
}

export const usd = (v: Scaled) => num.money(str(v));
export const usdSigned = (v: Scaled) => `${v > 0n ? '+' : v < 0n ? '−' : ''}${num.money(str(v < 0n ? -v : v))}`;
export const pct = (v: Scaled | null) => (v === null ? '—' : `${v > 0n ? '+' : v < 0n ? '−' : ''}${num.share(str(v < 0n ? -v : v))}`);
export const price = (v: Scaled) => num.price(str(v));
export const coinAmt = (v: Scaled) => num.coin(str(v));
export const tone = (v: Scaled | null) => (v === null || v === 0n ? 'flat' : v > 0n ? 'up' : 'down');
export const toNum = (v: Scaled) => Number(v) / Number(SCALE);
export const decOr0 = (v: string | null | undefined) => dec(v ?? null) ?? 0n;

const PLACES: Record<string, number> = { BTC: 0, ETH: 1, SOL: 2, HYPE: 3, LINK: 3, AVAX: 2, DOGE: 5, PURR: 4 };
/** A price at its market's tick, grouped: BTC 58,847 · ETH 1,659.5. */
export function priceAt(coin: string, v: Scaled): string {
  const places = PLACES[coin] ?? 2;
  const fixed = toFixedString(v < 0n ? -v : v, places);
  const [whole, frac] = fixed.split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${v < 0n ? '−' : ''}${grouped}${frac ? `.${frac}` : ''}`;
}
