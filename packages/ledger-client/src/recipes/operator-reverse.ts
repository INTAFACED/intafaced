import { movesCustomerBalance } from '../custody-layer.js';
import type { EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';

export const OPERATOR_REVERSAL_MODULE = 'ops';
export const OPERATOR_REVERSAL_REASON = 'operator.reversal';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDINAL = /^[1-9][0-9]{0,18}$/;

export interface OperatorReverseInput {
  readonly originalTxId: string;
  readonly entries: readonly EntryInput[];
  readonly ordinal: string;
  readonly why: string;
  readonly caseRef: string;
}

export function operatorReversalKey(originalTxId: string, ordinal: string): string {
  if (typeof originalTxId !== 'string' || !UUID.test(originalTxId)) {
    throw new InvalidEntryError('A reversal names the original transaction by its id (a UUID)');
  }
  if (typeof ordinal !== 'string' || !ORDINAL.test(ordinal)) {
    throw new InvalidEntryError('A reversal ordinal is a whole number from one, as a decimal string');
  }
  return `ops:reversal:${originalTxId.toLowerCase()}:${ordinal}`;
}

export function operatorReverse(input: OperatorReverseInput): PostRequest {
  const idempotencyKey = operatorReversalKey(input.originalTxId, input.ordinal);
  const why = typeof input.why === 'string' ? input.why.trim() : '';
  if (why === '') throw new InvalidEntryError('A reversal needs the reason the operators approved');
  const caseRef = typeof input.caseRef === 'string' ? input.caseRef.trim() : '';
  if (caseRef === '') throw new InvalidEntryError('A reversal needs the case reference of its approval');
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    throw new InvalidEntryError('A reversal needs the original transaction legs');
  }
  if (movesCustomerBalance(input.entries)) {
    throw new InvalidEntryError("A reversal touches only INTAFACED's own records; the original moves a customer's balance");
  }
  return {
    idempotencyKey,
    module: OPERATOR_REVERSAL_MODULE,
    reason: OPERATOR_REVERSAL_REASON,
    meta: { reverses: input.originalTxId.toLowerCase(), caseRef, why },
    entries: input.entries.map((e) => ({
      account: e.account,
      direction: e.direction === 'debit' ? 'credit' : 'debit',
      amount: e.amount,
    })),
  };
}
