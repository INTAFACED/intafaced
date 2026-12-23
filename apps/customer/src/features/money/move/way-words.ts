import type { VenueWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { num } from '../../../data';
import type { moveCopy } from './move-copy';
import { feeRow, type WithdrawWay } from './move-flow';

type T = ReturnType<typeof moveCopy.useCopy>['t'];
type Fees = Pick<VenueWithdrawal, 'fee' | 'networkFee'>;

export function arrivesIn(seconds: number | null, t: T): string {
  if (seconds === null) return t('Line not known');
  return seconds < 45
    ? t('Line arrives seconds', { count: seconds })
    : t('Line arrives minutes', { count: Math.max(1, Math.round(seconds / 60)) });
}

export function known(fee: Fees['fee'] | undefined, asset: string, t: T): string {
  return fee && fee.known ? `${num.exactPrice(fee.value)} ${asset}` : t('Line not known');
}

export function wayName(way: WithdrawWay, t: T): string {
  if (way.route) return way.network ?? '';
  return way.network ? t('Way standing', { network: way.network }) : t('Way standing unnamed');
}

/** Everything this way costs in one figure, to choose by: a small network fee says little beside a fee that comes on top of it. */
export function wayCost(way: WithdrawWay, asset: string, t: T): { label: string; value: string } {
  const row = feeRow(way.fees);
  const label = row.label === 'both' ? t('Line fees') : t('Line network fee');
  if (row.amount === null) return { label, value: t('Line not known') };
  const amount = `${num.exactPrice(row.amount)} ${asset}`;
  return { label, value: way.sendFee ? t('Line up to', { amount }) : amount };
}

/** What this way costs, each part on its own line: out of what arrives, once for a new account, and with every send. */
export function wayFees(way: WithdrawWay, fees: Fees, asset: string, t: T): { label: string; value: string }[] {
  if (!way.route) {
    const row = feeRow(fees);
    const label = row.label === 'both' ? t('Line fees') : t('Line network fee');
    return [{ label, value: row.amount === null ? t('Line not known') : `${num.exactPrice(row.amount)} ${asset}` }];
  }
  return [
    { label: t('Line network fee'), value: known(fees.networkFee, asset, t) },
    ...(way.openingFee
      ? [{ label: t('Line opening fee'), value: t('Line opening fee value', { amount: num.exactPrice(way.openingFee), asset }) }]
      : []),
    ...(way.sendFee ? [{ label: t('Line venue fee'), value: t('Line up to', { amount: `${num.exactPrice(way.sendFee)} ${asset}` }) }] : []),
  ];
}
