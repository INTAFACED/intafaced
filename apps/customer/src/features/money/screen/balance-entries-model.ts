import { coinName } from '@intafaced/contracts/coin-name';
import { z } from 'zod';
import { dec } from './deps';

const balanceEntriesSchema = z.object({
  assetId: z.string(),
  entries: z.array(
    z.object({
      entryId: z.string().nullable(),
      txId: z.string(),
      accountId: z.string(),
      reason: z.string(),
      direction: z.enum(['debit', 'credit']),
      amount: z.string(),
      postedAt: z.string(),
      state: z.literal('completed').optional(),
      fee: z.string().nullable().optional(),
    }),
  ),
  nextCursor: z.string().nullable(),
  sumCheck: z.object({ ok: z.literal(true), entriesSum: z.string(), balance: z.string(), entryCount: z.number().int() }),
});

export type BalanceEntriesPage = z.infer<typeof balanceEntriesSchema>;
export type BalanceEntryRow = BalanceEntriesPage['entries'][number];

export const BALANCE_ENTRIES_PAGE = 50;

/** The address holds the coin's name, as its records do: records of the futures account's dollars are filed under USDC. */
export const balanceEntriesHref = (asset: string, accountId?: string): string =>
  `/money/balance/${encodeURIComponent(coinName(asset))}${accountId && accountId !== 'all' ? `?account=${encodeURIComponent(accountId)}` : ''}`;

export const assetFromPath = (raw: string): string => {
  try {
    return coinName(decodeURIComponent(raw).trim().toUpperCase().slice(0, 16));
  } catch {
    return '';
  }
};

export function accountFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get('account');
  return value && (value === 'main' || /^[0-9a-f-]{36}$/i.test(value)) ? value : null;
}

export function signedOf(row: Pick<BalanceEntryRow, 'amount' | 'direction'>): bigint | null {
  const value = dec(row.amount);
  if (value === null) return null;
  return row.direction === 'debit' ? value : -value;
}

export function feeIsZero(fee: string): boolean {
  return dec(fee) === 0n;
}
