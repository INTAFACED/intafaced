import type { Amount } from '../money.js';
import type { EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { subAccountAvailable } from '../accounts.js';

const debit = (account: ReturnType<typeof subAccountAvailable>, amount: Amount): EntryInput => ({
  account,
  direction: 'debit',
  amount,
});
const credit = (account: ReturnType<typeof subAccountAvailable>, amount: Amount): EntryInput => ({
  account,
  direction: 'credit',
  amount,
});

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

export interface SubAccountTransferInput {
  transferId: string;
  fromSubAccountId: string;
  toSubAccountId: string;
  assetId: string;
  amount: Amount;
}

export function subAccountTransfer(input: SubAccountTransferInput): PostRequest {
  requirePositive('sub-account transfer amount', input.amount);

  if (!input.transferId) {
    throw new InvalidEntryError('transferId is required');
  }
  if (!input.fromSubAccountId || !input.toSubAccountId) {
    throw new InvalidEntryError('Both fromSubAccountId and toSubAccountId are required — never default to primary');
  }
  if (input.fromSubAccountId === input.toSubAccountId) {
    throw new InvalidEntryError('A sub-account transfer must have two different partitions');
  }
  if (!input.assetId) {
    throw new InvalidEntryError('assetId is required');
  }

  const from = subAccountAvailable(input.fromSubAccountId, input.assetId);
  const to = subAccountAvailable(input.toSubAccountId, input.assetId);

  return {
    idempotencyKey: `identity.sub_account.transfer:${input.transferId}`,
    module: 'identity',
    reason: 'identity.sub_account.transfer',
    meta: {
      transferId: input.transferId,
      fromSubAccountId: input.fromSubAccountId,
      toSubAccountId: input.toSubAccountId,
    },
    entries: [credit(from, input.amount), debit(to, input.amount)],
  };
}
