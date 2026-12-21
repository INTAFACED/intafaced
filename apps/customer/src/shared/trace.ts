import { createContext, useContext, useState } from 'react';
import { dec, decOrNull, ratio, str, times } from '../data/decimal';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';

export type Draft = { amount: string; inCoin: boolean };
export type Workspace = {
  selected?: string;
  closed?: boolean;
  shock?: number;
  drafts: Map<string, Draft>;
  sides: Map<string, 'buy' | 'sell'>;
};
export const TraceMemory = createContext<Map<string, Workspace> | null>(null);
export function useWorkspace(scope: string) {
  const memory = useContext(TraceMemory);
  const [work] = useState<Workspace>(() => memory?.get(scope) ?? { drafts: new Map(), sides: new Map() });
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

export function scenario(net: string | null, mark: string | null, units: string | null, side: 'buy' | 'sell', percent: number) {
  const before = dec(net),
    price = dec(mark),
    amount = dec(units);
  const impact = (value: bigint | null) => (value === null ? null : str(times(value, BigInt(percent) * 10n ** 16n)));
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

export type TicketView = {
  work: Workspace;
  remember: () => void;
  net: string | null;
  mark: string | null;
  spot: string | null;
  total: string | null;
  cashMark: string | null;
};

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
