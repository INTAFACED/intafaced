import { houseFees, railBoundary } from '../accounts.js';
import { parseAmount } from '../money.js';
import type { LedgerTx, PostRequest } from '../types.js';

/** Puts a fee of our own in `module`'s pot, so a test has INTAFACED money to move. It touches no customer's account. */
export function bookOwnFees(
  ledger: { post(request: PostRequest): Promise<LedgerTx> },
  fee: { module: string; assetId: string; amount: string; ref: string },
): Promise<LedgerTx> {
  const amount = parseAmount(fee.amount);
  return ledger.post({
    idempotencyKey: `test.fees:${fee.module}:${fee.ref}`,
    module: fee.module,
    reason: 'test.fees',
    entries: [
      { account: railBoundary('test', fee.assetId), direction: 'credit', amount },
      { account: houseFees(fee.module, fee.assetId), direction: 'debit', amount },
    ],
  });
}
