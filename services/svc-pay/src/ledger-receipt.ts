import { formatAmount, LedgerError, type Amount, type LedgerClient, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { canonicalIdentityOperationIntent } from '@intafaced/contracts/operation-identity-client';

export async function postPayRecipe(ledger: RecipePoster & Pick<LedgerClient, 'balance'>, call: PostRecipeCall): Promise<LedgerTx> {
  return checkPayLedgerReceipt(ledger, postRecipeRequest(call).request, await ledger.postRecipe(call));
}

export async function checkPayLedgerReceipt(ledger: Pick<LedgerClient, 'balance'>, request: PostRequest, tx: LedgerTx): Promise<LedgerTx> {
  const refuse = () => new LedgerError('Ledger acknowledgement does not match the original payment request', 'pay.ledger_receipt_mismatch');
  if (
    !tx ||
    typeof tx.id !== 'string' ||
    !tx.id.trim() ||
    typeof tx.hash !== 'string' ||
    !tx.hash.trim() ||
    !Number.isFinite(tx.postedAt?.getTime()) ||
    tx.idempotencyKey !== request.idempotencyKey ||
    tx.module !== request.module ||
    tx.reason !== request.reason ||
    canonicalIdentityOperationIntent(tx.meta) !== canonicalIdentityOperationIntent(request.meta ?? {}) ||
    !Array.isArray(tx.entries)
  )
    throw refuse();
  if (tx.entries.length === 0) return tx;
  if (tx.entries.length !== request.entries.length) throw refuse();
  const actual = [...tx.entries];
  for (const entry of request.entries) {
    const { accountId } = await ledger.balance(entry.account);
    if (!accountId) throw refuse();
    const at = actual.findIndex(
      (posted) =>
        posted.accountId === accountId &&
        posted.assetId === entry.account.assetId &&
        posted.direction === entry.direction &&
        posted.amount === entry.amount &&
        posted.txId === tx.id,
    );
    if (at < 0) throw refuse();
    actual.splice(at, 1);
  }
  return tx;
}

interface DepositTerms {
  userId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  railRef: string;
}

export function depositWire<T extends DepositTerms>(input: T): Omit<T, 'amount'> & { amount: string } {
  return { ...input, amount: formatAmount(input.amount) };
}

export function withdrawWire(input: { userId: string; assetId: string; amount: Amount; rail: string; withdrawalId: string; fee?: Amount }) {
  const { fee, ...rest } = input;
  return { ...rest, amount: formatAmount(input.amount), ...(fee === undefined ? {} : { fee: formatAmount(fee) }) };
}
