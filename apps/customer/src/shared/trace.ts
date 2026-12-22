import { createContext, useContext, useState } from 'react';
import { dec, decOrNull, ratio, str, times } from '../data/decimal';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';

export type Draft = { amount: string; inCoin: boolean };
export type Workspace = {
  selected?: string;
  shock?: number;
  drafts: Map<string, Draft>;
  sides: Map<string, 'buy' | 'sell'>;
};
export const TraceMemory = createContext<Map<string, Workspace> | null>(null);
const fresh = (): Workspace => ({ drafts: new Map(), sides: new Map() });
function workOf(memory: Map<string, Workspace>, scope: string): Workspace {
  const work = memory.get(scope) ?? fresh();
  memory.set(scope, work);
  return work;
}
export function useWorkspace(scope: string) {
  const memory = useContext(TraceMemory);
  const [alone] = useState(fresh);
  const work = memory ? workOf(memory, scope) : alone;
  return { work, remember: () => memory?.set(scope, work) };
}

export type Exposure = {
  spot: string | null;
  leveraged: string | null;
  net: string | null;
  distance: string | null;
};
export function exposure(spot: string | null, positions: readonly VenuePosition[] | null): Exposure {
  let leveraged: bigint | null = positions ? 0n : null;
  let distance: bigint | null = null;
  for (const p of positions ?? []) {
    const size = dec(p.size),
      mark = dec(p.markPrice);
    if (mark === null || mark <= 0n || size === null || size < 0n) {
      leveraged = null;
      break;
    }
    const signed = p.side === 'short' ? -size : size;
    if (leveraged !== null) leveraged += times(signed, mark);
    const liquidation = p.liquidationPrice?.known ? dec(p.liquidationPrice.value) : null;
    if (liquidation !== null) {
      const delta = ratio(p.side === 'short' ? liquidation - mark : mark - liquidation, mark);
      if (delta !== null && (distance === null || delta < distance)) distance = delta;
    }
  }
  const value = dec(spot);
  return {
    spot,
    leveraged: decOrNull(leveraged),
    net: value === null || leveraged === null ? null : str(value + leveraged),
    distance: decOrNull(distance),
  };
}

const PERCENT = 10n ** 16n;

export function shockOf(value: string | bigint | null, percent: number): string | null {
  const amount = typeof value === 'bigint' ? value : dec(value);
  return amount === null ? null : str(times(amount, BigInt(percent) * PERCENT));
}

export function scenario(net: string | null, mark: string | null, units: string | null, side: 'buy' | 'sell', percent: number) {
  const before = dec(net),
    price = dec(mark),
    amount = dec(units);
  const impact = (value: bigint | null) => shockOf(value, percent);
  const delta = price === null || price <= 0n || amount === null || amount <= 0n ? null : times(price, side === 'buy' ? amount : -amount);
  const after = before === null || delta === null ? null : before + delta;
  return { after: decOrNull(after), now: impact(before), projected: impact(after), difference: impact(delta) };
}

export const TraceMarket = createContext<{
  asset: string | undefined;
  select: (asset: string) => void;
  metrics: (asset: string) => { net: string | null; spot: string | null; leveraged: string | null; impact: string | null };
  hidden: boolean;
} | null>(null);

export type TradePreview = { side: 'buy' | 'sell'; units: string; total: string | null };

export type TicketView = {
  asset?: string;
  work: Workspace;
  remember: () => void;
  net: string | null;
  mark: string | null;
  spot: string | null;
  total: string | null;
  cashMark: string | null;
  units?: string | null;
  shock?: number;
  onShock?: (move: number) => void;
  onPreview?: (preview: TradePreview | null) => void;
};

export const MOVES = [-5, -1, 1, 5] as const;

export const moveWords = (move: number) => `${move > 0 ? '+' : move < 0 ? '−' : ''}${Math.abs(move)}%`;

export function tone(amount: string | null): 'gain' | 'loss' | undefined {
  const value = dec(amount);
  return value === null || value === 0n ? undefined : value < 0n ? 'loss' : 'gain';
}

function markAfter(mark: string | null, percent: number): string | null {
  const price = dec(mark);
  return price === null || price <= 0n ? null : str(price + times(price, BigInt(percent) * PERCENT));
}

export function moveCase(view: Pick<TicketView, 'net' | 'mark' | 'total'>, preview: TradePreview | null, percent: number) {
  const shown = scenario(view.net, view.mark, preview?.units ?? null, preview?.side ?? 'buy', percent);
  const plus = (base: string | null, change: string | null) => {
    const a = dec(base),
      b = dec(change);
    return a === null || b === null ? null : str(a + b);
  };
  return {
    mark: markAfter(view.mark, percent),
    now: shown.now,
    after: preview ? shown.projected : null,
    difference: preview ? shown.difference : null,
    account: preview ? plus(preview.total, shown.projected) : plus(view.total, shown.now),
  };
}

export type Shift =
  | { kind: 'grows' | 'shrinks'; of: 'loss' | 'gain'; by: string }
  | { kind: 'turns'; to: 'loss' | 'gain'; by: string }
  | { kind: 'opens'; to: 'loss' | 'gain'; by: string }
  | { kind: 'clears' | 'same' };

export function shiftOf(now: string | null, after: string | null): Shift | null {
  const a = dec(now),
    b = dec(after);
  if (a === null || b === null) return null;
  const size = (v: bigint) => (v < 0n ? -v : v);
  const side = (v: bigint) => (v < 0n ? ('loss' as const) : ('gain' as const));
  if (a === b) return { kind: 'same' };
  if (a !== 0n && b === 0n) return { kind: 'clears' };
  if (a === 0n) return { kind: 'opens', to: side(b), by: str(size(b)) };
  if (a < 0n !== b < 0n) return { kind: 'turns', to: side(b), by: str(size(b)) };
  return { kind: size(b) > size(a) ? 'grows' : 'shrinks', of: side(a), by: str(size(b - a)) };
}

export function projectedAccount(
  view: Pick<TicketView, 'spot' | 'total' | 'cashMark' | 'mark'>,
  units: string | null,
  cashChange: string | null,
  buy: boolean,
) {
  const total = dec(view.total),
    spot = dec(view.spot),
    mark = dec(view.mark),
    rate = dec(view.cashMark);
  const quantity = dec(units),
    cost = dec(cashChange);
  const weight = (part: bigint | null, all: bigint | null) =>
    part === null || all === null || all <= 0n || part < 0n ? null : decOrNull(ratio(part, all));
  const before = weight(spot, total);
  if (
    total === null ||
    spot === null ||
    mark === null ||
    mark <= 0n ||
    rate === null ||
    rate <= 0n ||
    quantity === null ||
    quantity <= 0n ||
    cost === null ||
    cost <= 0n
  )
    return { before, after: null, total: null };
  const asset = times(mark, quantity) * (buy ? 1n : -1n);
  if (spot + asset < 0n) return { before, after: null, total: null };
  const projected = total + asset + times(rate, cost) * (buy ? -1n : 1n);
  return { before, after: weight(spot + asset, projected), total: str(projected) };
}
