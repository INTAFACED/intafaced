import type { Amount } from '@intafaced/ledger-client/money';
import type { RealFill } from './types.js';

export const fillDelta = (fill: RealFill): Amount => (fill.side === 'buy' ? fill.size : -fill.size);

function chainSameCoin(items: readonly RealFill[]): readonly RealFill[] | null {
  const isChained = (list: readonly RealFill[]): boolean => {
    for (let j = 1; j < list.length; j += 1) {
      const prev = list[j - 1];
      const cur = list[j];
      if (!prev || !cur || prev.before + fillDelta(prev) !== cur.before) return false;
    }
    return true;
  };
  if (isChained(items)) return items;
  const used = Array.from({ length: items.length }, () => false);
  const out: RealFill[] = [];
  const search = (expectedBefore: Amount | null): boolean => {
    if (out.length === items.length) return true;
    for (let k = 0; k < items.length; k += 1) {
      if (used[k]) continue;
      const item = items[k];
      if (!item) continue;
      if (expectedBefore !== null && item.before !== expectedBefore) continue;
      used[k] = true;
      out.push(item);
      if (search(item.before + fillDelta(item))) return true;
      out.pop();
      used[k] = false;
    }
    return false;
  };
  return search(null) ? out : null;
}

/** Keeps ascending `atMs` order and, when fills for the same coin share one millisecond, ensures their `before` chain lines up. */
export function orderSameMsFills(lines: readonly RealFill[]): RealFill[] {
  const sorted = [...lines].sort((a, b) => a.atMs - b.atMs);
  for (let i = 0; i < sorted.length;) {
    const ms = sorted[i]?.atMs;
    let end = i + 1;
    while (end < sorted.length && sorted[end]?.atMs === ms) end += 1;
    if (end - i >= 2) {
      const byCoin = new Map<string, number[]>();
      for (let k = i; k < end; k += 1) {
        const coin = sorted[k]?.coin;
        if (coin === undefined) continue;
        const list = byCoin.get(coin);
        if (list) list.push(k);
        else byCoin.set(coin, [k]);
      }
      for (const indices of byCoin.values()) {
        if (indices.length < 2 || indices.length > 16) continue;
        const items = indices.flatMap((idx) => {
          const item = sorted[idx];
          return item ? [item] : [];
        });
        const chained = chainSameCoin(items);
        if (!chained) continue;
        for (let j = 0; j < indices.length; j += 1) {
          const slot = indices[j];
          const fill = chained[j];
          if (slot !== undefined && fill) sorted[slot] = fill;
        }
      }
    }
    i = end;
  }
  return sorted;
}
