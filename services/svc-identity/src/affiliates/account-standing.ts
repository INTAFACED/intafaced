import type { AccountState } from '@intafaced/contracts';
import type { CommissionRow } from './commission.js';

export type AccountStandingReader = { accountState(userId: string): Promise<AccountState | null> };

export async function beneficiariesWhoCannotReceive(
  accounts: AccountStandingReader,
  rows: readonly Pick<CommissionRow, 'beneficiaryId'>[],
): Promise<ReadonlySet<string>> {
  const ids = [...new Set(rows.map((r) => r.beneficiaryId))];
  const states = await Promise.all(ids.map(async (id) => [id, await accounts.accountState(id)] as const));
  return new Set(states.filter(([, s]) => !s || s.status !== 'active' || s.archived).map(([id]) => id));
}
