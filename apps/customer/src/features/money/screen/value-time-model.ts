import type { BankValueBridge, BankValueOverTime, BankValuePoint } from '@intafaced/contracts/bank-value-history';
import { dec, str } from '../../../data/decimal';
import type { LinePoint } from './pnl-time-model';

export {
  BANK_VALUE_HISTORY_TOO_LARGE,
  BANK_VALUE_HISTORY_UNAVAILABLE,
  BANK_VALUE_RANGE_INVALID,
  BANK_VALUE_RANGE_TOO_LONG,
} from '@intafaced/contracts/bank-value-history';
export const VALUE_PRICES_DOWN = 'bank.prices_unavailable';
export type { BankValueBridge, BankValueOverTime, BankValuePoint };

export function valueLine(points: readonly BankValuePoint[]): LinePoint[] {
  return points.map((point) => ({ at: point.at, usd: point.valueUsd }));
}

export function valueMissingOf(points: readonly BankValuePoint[]): { count: number; coins: string[] } {
  const coins = new Set<string>();
  let count = 0;
  for (const point of points) {
    if (point.valueUsd !== null) continue;
    count += 1;
    for (const item of point.missing) coins.add(item.assetId);
  }
  return { count, coins: [...coins].sort() };
}

export type BridgeLeg = 'opening' | 'deposits' | 'withdrawals' | 'fees' | 'otherFlows' | 'marketMove' | 'closing';

export const BRIDGE_LEGS: ReadonlyArray<{ leg: BridgeLeg; sign: 1 | -1 | 0 }> = [
  { leg: 'opening', sign: 1 },
  { leg: 'deposits', sign: 1 },
  { leg: 'withdrawals', sign: -1 },
  { leg: 'fees', sign: -1 },
  { leg: 'otherFlows', sign: 1 },
  { leg: 'marketMove', sign: 1 },
  { leg: 'closing', sign: 0 },
];

export function bridgeValue(bridge: BankValueBridge, leg: BridgeLeg): string | null {
  return bridge[`${leg}Usd` as const];
}

export function signedLine(value: string | null, sign: 1 | -1 | 0): string | null {
  const parsed = dec(value);
  if (parsed === null) return null;
  return str(sign === -1 ? -parsed : parsed);
}
