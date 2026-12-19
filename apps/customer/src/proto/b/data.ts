/** Live figures for direction B's panels, worked out from the demo world and the demo price walk. */
import { getWorld, useWorld, type Position } from '../box/store';
import { liveOf, num, useTick } from './live';

export type LivePosition = Position & {
  mark: number;
  entry: number;
  qty: number;
  value: number;
  pnl: number;
  pnlPct: number;
  liq: number;
  lev: number;
  marginNum: number;
};

export const markOf = (coin: string) => {
  const l = liveOf(coin)?.last;
  if (l !== undefined) return l;
  return num(getWorld().coins.find((c) => c.coin === coin)?.last);
};

export function livePositions(): LivePosition[] {
  return getWorld().positions.map((p) => {
    const mark = markOf(p.coin);
    const entry = num(p.entryPrice);
    const qty = num(p.size);
    const sign = p.side === 'long' ? 1 : -1;
    const pnl = (mark - entry) * qty * sign;
    const marginNum = num(p.margin);
    const liqRaw = (p as unknown as { liquidationPrice?: { known: boolean; value?: string } }).liquidationPrice;
    return {
      ...p,
      mark,
      entry,
      qty,
      value: mark * qty,
      pnl,
      pnlPct: marginNum ? pnl / marginNum : NaN,
      liq: liqRaw?.known ? num(liqRaw.value) : NaN,
      lev: p.leverageBps / 10_000,
      marginNum,
    };
  });
}

export function account() {
  const w = getWorld();
  const ps = livePositions();
  const seeded = w.positions.reduce((s, p) => s + num(p.unrealisedPnl), 0);
  const used = ps.reduce((s, p) => s + p.marginNum, 0);
  const upnl = ps.reduce((s, p) => s + p.pnl, 0);
  const free = num(w.cash.futures);
  const equity = free + used + (upnl - seeded);
  const maintenance = used / 4;
  const ratio = equity > 0 ? maintenance / equity : NaN;
  const spot = num(w.cash.spot);
  const held = Object.entries(w.held).reduce((s, [coin, amount]) => s + num(amount) * markOf(coin), 0);
  return { equity, free, used, upnl, maintenance, ratio, spot, held, total: equity + spot + held };
}

/** Subscribes a panel to the world and to the price walk together. */
export function useLive() {
  useTick();
  return useWorld();
}
