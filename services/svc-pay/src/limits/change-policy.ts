import { compare, type Amount } from '@intafaced/ledger-client';

export interface LimitFigures {
  readonly perTx: Amount;
  readonly rolling24h: Amount;
}

export const sameFigures = (a: LimitFigures | null, b: LimitFigures | null): boolean =>
  a === null || b === null ? a === b : a.perTx === b.perTx && a.rolling24h === b.rolling24h;

export function limitDualReasons(before: LimitFigures | null, after: LimitFigures | null): string[] {
  if (after === null) return [];
  if (before === null) return ['limit_set'];
  const reasons: string[] = [];
  if (compare(after.perTx, before.perTx) > 0) reasons.push('per_tx_raised');
  if (compare(after.rolling24h, before.rolling24h) > 0) reasons.push('rolling_24h_raised');
  return reasons;
}
