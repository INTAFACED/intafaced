import { displayPlaces, estimateDays, estimateInterest } from './interest-estimate';
import { formPreviewCopy } from './form-preview-copy';
import type { Holding } from './client';
import { dayDate, utcDay } from '../../shared/time';

type Row = [string, string];
type Format = (value: string, asset: string) => string;

export function availableRow(asset: string, holdings: readonly Holding[] | null, fmt: Format): Row {
  const { t } = formPreviewCopy;
  if (holdings === null) return [t('available'), t('availableUnknown')];
  const found = holdings.find((holding) => holding.assetId === asset);
  return [t('available'), found ? fmt(found.available, asset) : t('availableNone', { asset })];
}

export type EarnPool = { name: string; assetId: string; kind: 'flexible' | 'fixed'; aprBps: number; termDays: number | null };

export function maturityDate(termDays: number, now: Date): string {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + termDays));
  return dayDate(utcDay(at), undefined, now.getTime(), { year: true });
}

function estimateRows(
  values: Record<string, string>,
  field: string,
  asset: string,
  aprBps: number,
  termDays: number | null,
  fmt: Format,
  basis: 'pool' | 'loan',
): Row[] {
  const { t } = formPreviewCopy;
  const days = estimateDays(termDays);
  const estimate = estimateInterest({
    amount: values[field] ?? '',
    aprBps,
    days,
    compounding: basis === 'loan' ? 'daily' : 'simple',
    places: displayPlaces(asset),
  });
  const how =
    basis === 'loan'
      ? t('estimateBasisLoan')
      : termDays !== null && termDays > 0
        ? t('estimateBasisTerm', { days })
        : t('estimateBasisYear');
  const value = !estimate
    ? t('estimateEmpty')
    : estimate.belowDisplay
      ? t('estimateTiny', { amount: fmt(estimate.smallest, asset) })
      : t('estimateValue', { amount: fmt(estimate.interest, asset) });
  return [
    [t('estimate'), value],
    [t('estimateHow'), how],
  ];
}

export function earnFormFacts(pool: EarnPool, available: Row, now: Date, bps: (value: number) => string): Row[] {
  const { t } = formPreviewCopy;
  const rows: Row[] = [
    [t('pool'), pool.name],
    [t('apr'), bps(pool.aprBps)],
    [
      t('term'),
      pool.termDays !== null ? t('termFixed', { days: pool.termDays }) : pool.kind === 'fixed' ? t('termNotStated') : t('termFlexible'),
    ],
  ];
  if (pool.termDays !== null && pool.termDays > 0)
    rows.push([t('maturity'), t('maturityIfToday', { date: maturityDate(pool.termDays, now) })]);
  rows.push(available);
  return rows;
}

export function earnLiveRows(pool: EarnPool, values: Record<string, string>, fmt: Format): Row[] {
  if (pool.kind === 'fixed' && pool.termDays === null) return [[formPreviewCopy.t('estimate'), formPreviewCopy.t('estimateNoTerm')]];
  return estimateRows(values, 'amount', pool.assetId, pool.aprBps, pool.termDays, fmt, 'pool');
}

export type LoanProduct = {
  name: string;
  debtAssetId: string;
  collateralAssetId: string;
  aprBps: number;
  maxLtvBps: number;
  marginCallLtvBps: number;
  liquidationLtvBps: number;
};

export function loanFormFacts(product: LoanProduct, availableCollateral: Row, bps: (value: number) => string): Row[] {
  const { t } = formPreviewCopy;
  return [
    [t('product'), product.name],
    [t('apr'), bps(product.aprBps)],
    availableCollateral,
    [t('loanMaxLtv'), t('ltvOf', { percent: bps(product.maxLtvBps) })],
    [t('loanMarginCall'), t('ltvReaches', { percent: bps(product.marginCallLtvBps) })],
    [t('loanLiquidation'), t('ltvReaches', { percent: bps(product.liquidationLtvBps) })],
    [t('loanPriceRows'), t('loanNoPrice')],
  ];
}

export function loanLiveRows(product: LoanProduct, values: Record<string, string>, fmt: Format): Row[] {
  return estimateRows(values, 'principal', product.debtAssetId, product.aprBps, null, fmt, 'loan');
}
