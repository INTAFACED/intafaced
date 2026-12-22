import { Stats, type Stat } from '@intafaced/ui/app';
import { num } from '../../../data';
import { dec, str } from '../../../data/decimal';
import type { OrderPage } from '../schemas';
import { ordersDeskCopy } from './orders-desk-copy';

type Trade = OrderPage['trades'][number];

function totals(rows: readonly Trade[], pick: (row: Trade) => { value: string | undefined; unit: string }): string | null {
  const sums = new Map<string, bigint>();
  for (const row of rows) {
    const { value, unit } = pick(row);
    const amount = dec(value);
    if (amount === null) continue;
    sums.set(unit, (sums.get(unit) ?? 0n) + amount);
  }
  if (sums.size === 0) return null;
  return [...sums].map(([unit, sum]) => `${num.exact(str(sum))} ${unit}`).join(' · ');
}

export function OrdersSummary({
  rows,
  userId,
  counts,
}: {
  rows: readonly Trade[];
  userId: string | null;
  counts: { active: number; completed: number; cancelled: number };
}) {
  const { t } = ordersDeskCopy.useCopy();
  const done = rows.filter((row) => row.tab === 'completed');
  const bought = done.filter((row) => row.buyerId === userId);
  const sold = done.filter((row) => row.buyerId !== userId);
  const active = rows.filter((row) => row.tab === 'in_progress' || row.tab === 'in_dispute');
  const finished = counts.completed + counts.cancelled;
  const escrow = totals(active, (row) => ({ value: row.amount, unit: row.asset }));
  const boughtSum = totals(bought, (row) => ({ value: row.amount, unit: row.asset }));
  const paid = totals(bought, (row) => ({ value: row.fiatAmount, unit: row.fiatCurrency }));
  const soldSum = totals(sold, (row) => ({ value: row.amount, unit: row.asset }));
  const got = totals(sold, (row) => ({ value: row.fiatAmount, unit: row.fiatCurrency }));
  const items: Stat[] = [
    {
      key: 'active',
      label: t('Active'),
      value: String(counts.active),
      sub: escrow === null ? t('Active none') : t('Active sub', { amounts: escrow }),
    },
    {
      key: 'completed',
      label: t('Completed'),
      value: String(counts.completed),
      sub: finished === 0 ? t('Completed none') : t('Completed sub', { rate: String(Math.round((counts.completed / finished) * 100)) }),
    },
    {
      key: 'bought',
      label: t('Bought'),
      value: boughtSum ?? t('Nothing'),
      sub: paid === null ? undefined : t('Paid sub', { amounts: paid }),
    },
    {
      key: 'sold',
      label: t('Sold'),
      value: soldSum ?? t('Nothing'),
      sub: got === null ? undefined : t('Got sub', { amounts: got }),
    },
  ];
  return (
    <section className="p2p-summary" aria-label={t('Summary')}>
      <Stats items={items} label={t('Summary')} />
      <p className="act-note">{t('Shown')}</p>
    </section>
  );
}
