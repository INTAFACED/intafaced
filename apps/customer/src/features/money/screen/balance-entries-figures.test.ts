import { describe, expect, it } from 'vitest';
import type { BalanceEntryRow } from './balance-entries-model';
import { entryFigures } from './balance-entries-figures';

const row = (direction: 'debit' | 'credit', amount: string): BalanceEntryRow => ({
  entryId: null,
  txId: `tx-${direction}-${amount}`,
  accountId: 'main',
  reason: 'test',
  direction,
  amount,
  postedAt: '2026-12-22T00:00:00.000Z',
});
const check = (balance: string, entryCount: number) => ({ ok: true as const, entriesSum: balance, balance, entryCount });

describe('the balance after each entry', () => {
  // Catches: a balance after an entry worked out from part of the list, or from a list that doesn't start at nothing, shown as if the ledger said it.
  it('walks back from the balance to nothing, and says nothing when the entries read so far can’t prove it', () => {
    const rows = [row('credit', '0.4'), row('debit', '0.5'), row('debit', '1')];
    expect(entryFigures(rows, check('1.1', 3))).toEqual({ moneyIn: '1.5', moneyOut: '0.4', after: ['1.1', '1.5', '1'] });
    expect(entryFigures(rows.slice(0, 2), check('1.1', 3))).toBeNull();
    expect(entryFigures(rows, check('1.2', 3))).toBeNull();
    expect(entryFigures([row('debit', 'x')], check('1', 1))).toBeNull();
  });
});
