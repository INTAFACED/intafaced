import { useState } from 'react';
import { nearestOf } from '../../base/distance.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, MarketId } from '../../plug.ts';
import { usePlug } from './kit.tsx';

/** So many orders of one coin stand in its list. A few more than that still do, so that no line stands for what would have fitted. */
const FEW = 12;
/** Hundreds of orders in one coin: those the price reaches next, in the order they came in, and how many wait further away. */
export function useNearest<T extends { id: string; at: Dec | null }>(
  market: MarketId,
  all: readonly T[],
): { shown: readonly T[]; left: number; open: () => void } {
  const plug = usePlug(),
    [whole, set] = useState(false),
    long = !whole && all.length > FEW + 3,
    near = usePart(plug.quote(market), (q) => (long ? JSON.stringify(nearestOf(all, q.mark, FEW).map((x) => x.id)) : ''));
  if (!long) return { shown: all, left: 0, open: () => {} };
  const ids = new Set<string>('value' in near && near.value ? (JSON.parse(near.value) as string[]) : all.slice(0, FEW).map((x) => x.id)),
    shown = all.filter((x) => ids.has(x.id));
  return { shown, left: all.length - shown.length, open: () => set(true) };
}
