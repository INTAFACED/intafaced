/** Only trades from a size on, in dollars. The tape itself holds the last few dozen, so what fits is kept here as it comes by. */
import { useEffect, useState } from 'react';
import type { Dec, Live, Print } from '../../../plug';
import { cmp, mul } from '../../../base/dec';

/** The choices, in dollars. The empty one is every trade. */
export const FROM = [
  ['', 'Any size'],
  ['1000', '$1K+'],
  ['5000', '$5K+'],
  ['10000', '$10K+'],
  ['25000', '$25K+'],
  ['50000', '$50K+'],
  ['100000', '$100K+'],
  ['250000', '$250K+'],
  ['500000', '$500K+'],
  ['1000000', '$1M+'],
] as const;
/** What was kept from an older version, or by hand, is one of the choices or it is nothing. */
export const fromOf = (kept: unknown): Dec => FROM.find(([v]) => v === kept)?.[0] ?? '';
export const worth = (t: Pick<Print, 'price' | 'size'>): Dec => mul(t.price, t.size, 'floor');
const MOST = 200;
/** Those of `now` that are big enough, before the ones already kept, the newest first and each once. The same list when nothing came. */
export function gathered(kept: readonly Print[], now: readonly Print[], from: Dec): readonly Print[] {
  const known = new Set(kept.map((t) => t.id)),
    fresh = now.filter((t) => !known.has(t.id) && cmp(worth(t), from) >= 0);
  return fresh.length ? [...fresh, ...kept].sort((a, b) => b.at - a.at).slice(0, MOST) : kept;
}
const NOTHING: readonly Print[] = [];
/** Null while every size is shown. */
export function useBigger(source: Live<readonly Print[]>, from: Dec): readonly Print[] | null {
  const [held, hold] = useState<{ source: unknown; from: Dec; rows: readonly Print[] }>({ source, from, rows: NOTHING });
  useEffect(() => {
    if (!from) return;
    function look() {
      const now = source.read();
      if (!('value' in now)) return;
      hold((was) => {
        const same = was.source === source && was.from === from,
          rows = gathered(same ? was.rows : NOTHING, now.value, from);
        return same && rows === was.rows ? was : { source, from, rows };
      });
    }
    look();
    return source.watch(look);
  }, [source, from]);
  if (!from) return null;
  return held.source === source && held.from === from ? held.rows : NOTHING;
}
