import { dec, str } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import { signedOf, type BalanceEntriesPage, type BalanceEntryRow } from './balance-entries-model';

export interface EntryFigures {
  readonly moneyIn: Decimal;
  readonly moneyOut: Decimal;
  readonly after: readonly Decimal[];
}

export function entryFigures(rows: readonly BalanceEntryRow[], check: BalanceEntriesPage['sumCheck']): EntryFigures | null {
  const balance = dec(check.balance);
  if (balance === null || rows.length !== check.entryCount) return null;
  let moneyIn = 0n;
  let moneyOut = 0n;
  let left = balance;
  const after: Decimal[] = [];
  for (const row of rows) {
    const signed = signedOf(row);
    if (signed === null) return null;
    after.push(str(left));
    left -= signed;
    if (signed > 0n) moneyIn += signed;
    else moneyOut -= signed;
  }
  return left === 0n ? { moneyIn: str(moneyIn), moneyOut: str(moneyOut), after } : null;
}
