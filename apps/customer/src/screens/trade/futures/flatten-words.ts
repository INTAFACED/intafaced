import type { futuresVenueCopy } from './venue-copy';

type Words = Pick<ReturnType<typeof futuresVenueCopy.forLocale>, 't'>;

export function flattenHowWords({ t }: Words, orders: number, positions: number, pct: string | null): string {
  const pctShown = pct ?? '—';
  if (orders === 0 && positions === 0) return t('Flatten how nothing');
  const ordersShown = t('Flatten open orders', { count: orders });
  const positionsShown = t('Flatten positions', { count: positions });
  if (positions === 0) return t('Flatten how orders', { orders: ordersShown });
  if (orders === 0) return t('Flatten how positions', { positions: positionsShown, pct: pctShown });
  return t('Flatten how', { orders: ordersShown, positions: positionsShown, pct: pctShown });
}
