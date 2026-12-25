import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import { formatAmount, parseAmount } from '../../../shared/money';

export interface VenueFigures {
  readonly asset: VenueWithdrawalAsset;
  readonly withdrawable: string;
  readonly locked: string;
  readonly feeTaken?: true;
}

export function venueFigures(
  rows: readonly { asset: string; free: string; locked: string }[],
  asset: VenueWithdrawalAsset,
  reported?: string,
): VenueFigures {
  const row = rows.find((r) => r.asset === asset);
  const locked = row?.locked ?? '0';
  return reported !== undefined
    ? { asset, withdrawable: reported, locked, feeTaken: true }
    : { asset, withdrawable: row?.free ?? '0', locked };
}

export function askable(figures: Pick<VenueFigures, 'withdrawable' | 'feeTaken'>, fee: string | null): string {
  if (figures.feeTaken || !fee) return figures.withdrawable;
  const left = parseAmount(figures.withdrawable) - parseAmount(fee);
  return formatAmount(left > 0n ? left : 0n);
}
