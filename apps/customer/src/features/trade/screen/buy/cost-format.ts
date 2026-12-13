import { fmtAmount, fmtUsd } from '../../../../data';
import type { CostRows } from './cost';

export function formatGet(
  get: CostRows['get'],
  baseAsset: string,
  places: number,
  t: (key: '{amount} {coin} after the fee', params: { amount: string; coin: string }) => string,
): string | null {
  if (get === null) return null;
  if (get.kind === 'money') return fmtUsd(get.amount);
  if (get.afterFee) return t('{amount} {coin} after the fee', { amount: fmtAmount(get.amount, { places: 8 }), coin: baseAsset });
  return `${fmtAmount(get.amount, { places })} ${baseAsset}`;
}
