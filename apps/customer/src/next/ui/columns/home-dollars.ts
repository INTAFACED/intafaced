import { borrowedNow } from '../../base/borrowed.ts';
import { noBetter } from '../../base/cents.ts';
import { cmp, neg, sub } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { inCents } from '../../base/total.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, Holding, Plug } from '../../plug.ts';
import { useWould } from '../glass/would-is.ts';
import { seenOf } from './kit.tsx';
import { useAt } from './times.tsx';

type Dollar = { where: Holding['where'] } | { where: Holding['where']; name: 'Dollars to spend' | 'Set aside' | 'Borrowed'; value: Dec };

/**
 * The same cents as Pay. If either side is missing or they disagree, name only what is owned. So too where all of `whole`, the whole cents that lie there, is
 * free and `total` is a cent more: it was rounded up, and nobody set that cent aside.
 */
function spendingRows(total: Dec | null, free: Dec | null, whole: Dec | null): Dollar[] {
  const where = 'spending';
  if (total === null || free === null || cmp(free, '0') < 0 || cmp(free, total) > 0) return [{ where }];
  if (cmp(total, free) > 0 && (whole === null || cmp(whole, free) <= 0)) return [{ where }];
  const rows: Dollar[] = [{ where, name: 'Dollars to spend', value: free }];
  if (cmp(total, free) > 0) rows.push({ where, name: 'Set aside', value: sub(total, free) });
  return rows;
}

/** The free amount is today's. It doesn't belong beside the total for a past moment, a preview or another account. */
export function useHomeDollars(plug: Plug, holdings: readonly Holding[] | null, own: boolean): Dollar[] {
  const dollars = (holdings ?? []).filter((h) => h.asset === 'USDC' && !h.onItsWay);
  const then = useAt(() => 'then');
  const preview = useWould((t) => t.cash.has('spending'));
  const live = own && !then && !preview && plug.replayAt === undefined && !borrowedNow(plug) && dollars.some((h) => h.where === 'spending');
  const spending = (all: readonly Holding[]) => all.find((x) => x.where === 'spending' && x.asset === 'USDC' && !x.aside && !x.onItsWay);
  const total = usePart(live ? plug.holdings : NOT_YET, (all) => {
    const h = spending(all);
    return h ? inCents(h) : null;
  });
  const whole = usePart(live ? plug.holdings : NOT_YET, (all) => {
    const value = spending(all)?.value ?? null;
    return value === null ? null : noBetter(value);
  });
  const free = usePart((live && plug.spend?.now) || NOT_YET, (s) => s?.parts.find((p) => p.pocket === 'spending')?.amount ?? null);
  // Of a past moment only the sum is known, with the loan off it.
  const loan = usePart(
    then ? NOT_YET : seenOf(plug).holdings,
    (all) => all.find((x) => x.where === 'trading' && x.asset === 'USDC' && !x.onItsWay)?.borrowed?.cents ?? null,
  );
  return dollars.flatMap(({ where }): Dollar[] => {
    if (where === 'spending' && total.is === 'known' && whole.is === 'known' && free.is === 'known')
      return spendingRows(total.value, free.value, whole.value);
    return where === 'trading' && 'value' in loan && loan.value
      ? [{ where }, { where, name: 'Borrowed', value: neg(loan.value) }]
      : [{ where }];
  });
}
