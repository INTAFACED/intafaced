import { formatAmount, LedgerError, type Amount, type LedgerClient, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { canonicalIdentityOperationIntent } from '@intafaced/contracts/operation-identity-client';

/** Compact provider ACKs contain no entries. Rich receipts must prove every original leg. */
export async function postPayLedger(ledger: LedgerClient, request: PostRequest): Promise<LedgerTx> {
  return checkPayLedgerReceipt(ledger, request, await ledger.post(request));
}

/**
 * A recipe named on the ledger's `postRecipe` door, with the same receipt proof: the ledger builds the post, and its
 * receipt must match, leg for leg, the post the door's own builder makes from this call (`postRecipeRequest`).
 */
export async function postPayRecipe(ledger: RecipePoster & Pick<LedgerClient, 'balance'>, call: PostRecipeCall): Promise<LedgerTx> {
  return checkPayLedgerReceipt(ledger, postRecipeRequest(call).request, await ledger.postRecipe(call));
}

/** The same proof for a transaction found under the request's key (`getTxByKey`) instead of returned by its post. */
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
    // Only account identity is used. A present-day balance proves no earlier effect.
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

/** A deposit's terms as svc-pay holds them: the amount a scaled bigint. */
interface DepositTerms {
  userId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  railRef: string;
}

/** `deposit`'s inputs on the door's wire (`depositReverse`'s with its `depositId`): the amount a decimal string. */
export function depositWire<T extends DepositTerms>(input: T): Omit<T, 'amount'> & { amount: string } {
  return { ...input, amount: formatAmount(input.amount) };
}

/**
 * A withdrawal's inputs on the door's wire, for its hold, settle or reverse: decimal strings, and the fee only when the
 * withdrawal carries one (it then rides every step; `withdrawHold`'s recipe says how).
 */
export function withdrawWire(input: { userId: string; assetId: string; amount: Amount; rail: string; withdrawalId: string; fee?: Amount }) {
  const { fee, ...rest } = input;
  return { ...rest, amount: formatAmount(input.amount), ...(fee === undefined ? {} : { fee: formatAmount(fee) }) };
}
