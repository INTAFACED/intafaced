import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { accountKey } from '../client.js';
import { BANK_TRANSFER_KEY_SPACES, type BankTransferKeySpace } from './bank.js';

export class BankTransferReversalError extends InvalidEntryError {
  override readonly code: 'bank.transfer.partial_reversal' | 'bank.transfer.consent_missing';
  constructor(code: 'bank.transfer.partial_reversal' | 'bank.transfer.consent_missing', message: string) {
    super(message);
    this.code = code;
    this.name = 'BankTransferReversalError';
  }
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: unknown): asserts value is Amount {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be a positive amount`);
}

export const NOT_CONSENT_REVERSIBLE = ['rail', 'recovery'] as const satisfies readonly BankTransferKeySpace[];
export type BankTransferReversalKeySpace = Exclude<BankTransferKeySpace, (typeof NOT_CONSENT_REVERSIBLE)[number]>;

export interface BankTransferReversalInput {
  originalKeySpace: BankTransferReversalKeySpace;
  transferId: string;
  occurrence: number;
  consentId: string;
  originalFrom: AccountRef;
  originalTo: AccountRef;
  originalAmount: Amount;
  amount: Amount;
}

export function bankTransferReversalKey(space: BankTransferReversalKeySpace, transferId: string, occurrence: number): string {
  if ((NOT_CONSENT_REVERSIBLE as readonly string[]).includes(space) || !BANK_TRANSFER_KEY_SPACES.includes(space)) {
    throw new InvalidEntryError(`A consented reversal is for an internal send; key space ${String(space)} is not one`);
  }
  if (typeof transferId !== 'string' || transferId.trim() === '') throw new InvalidEntryError('A reversal needs the original transfer id');
  if (!Number.isInteger(occurrence) || occurrence < 0) {
    throw new InvalidEntryError(`Occurrence must be a non-negative integer, got ${occurrence}`);
  }
  return `bank.transfer.reverse:${space}:${transferId.trim()}:${occurrence}`;
}

export function bankTransferReversal(input: BankTransferReversalInput): PostRequest {
  requirePositive('reversal amount', input.amount);
  requirePositive('original amount', input.originalAmount);
  if (input.amount !== input.originalAmount) {
    throw new BankTransferReversalError(
      'bank.transfer.partial_reversal',
      'A consented reversal moves the whole original amount, never part or more',
    );
  }
  const idempotencyKey = bankTransferReversalKey(input.originalKeySpace, input.transferId, input.occurrence);
  if (typeof input.consentId !== 'string' || input.consentId.trim() === '') {
    throw new BankTransferReversalError(
      'bank.transfer.consent_missing',
      'A reversal of a posted internal send needs the recipient consent id',
    );
  }
  const { originalFrom, originalTo } = input;
  if (originalFrom.assetId !== originalTo.assetId) throw new InvalidEntryError('A reversal cannot change asset');
  if (accountKey(originalFrom) === accountKey(originalTo)) throw new InvalidEntryError('A reversal must have two different accounts');
  if (originalFrom.kind !== 'available' || originalTo.kind !== 'available') {
    throw new InvalidEntryError('A reversal moves between available accounts only');
  }
  return {
    idempotencyKey,
    module: 'bank',
    reason: 'bank.transfer.reversed',
    meta: {
      keySpace: input.originalKeySpace,
      transferId: input.transferId.trim(),
      occurrence: input.occurrence,
      consentId: input.consentId.trim(),
    },
    entries: [credit(originalTo, input.amount), debit(originalFrom, input.amount)],
  };
}
