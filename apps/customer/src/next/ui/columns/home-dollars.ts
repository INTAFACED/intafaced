import { borrowedNow } from '../../base/borrowed.ts';
import { cmp, sub } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { inCents } from '../../base/total.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, Holding, Plug } from '../../plug.ts';
import { useWould } from '../glass/would.ts';
import { useAt } from './times.tsx';

export type SpendingRow = { name: 'Dollars to spend' | 'Set aside'; amount: Dec };
type Dollar = { where: Holding['where']; part?: SpendingRow };

/** The same cents as Pay. If either side is missing or they disagree, name only what is owned. */
function spendingRows(total: Dec | null, free: Dec | null): Dollar[] {
  const where = 'spending';
  if (total === null || free === null || cmp(free, '0') < 0 || cmp(free, total) > 0) return [{ where }];
  const rows: Dollar[] = [{ where, part: { name: 'Dollars to spend', amount: free } }];
  if (cmp(total, free) > 0) rows.push({ where, part: { name: 'Set aside', amount: sub(total, free) } });
  return rows;
}

/** The free amount is today's. It doesn't belong beside the total for a past moment, a preview or another account. */
export function useHomeDollars(plug: Plug, holdings: readonly Holding[] | null, own: boolean): Dollar[] {
  const dollars = (holdings ?? []).filter((h) => h.asset === 'USDC' && !h.onItsWay);
  const then = useAt(() => 'then');
  const preview = useWould((t) => t.cash.has('spending'));
  const live = own && !then && !preview && plug.replayAt === undefined && !borrowedNow(plug) && dollars.some((h) => h.where === 'spending');
  const total = usePart(live ? plug.holdings : NOT_YET, (all) => {
    const h = all.find((x) => x.where === 'spending' && x.asset === 'USDC' && !x.aside && !x.onItsWay);
    return h ? inCents(h) : null;
  });
  const free = usePart((live && plug.spend?.now) || NOT_YET, (s) => s?.parts.find((p) => p.pocket === 'spending')?.amount ?? null);
  return dollars.flatMap(({ where }) =>
    where === 'spending' && total.is === 'known' && free.is === 'known' ? spendingRows(total.value, free.value) : [{ where }],
  );
}
