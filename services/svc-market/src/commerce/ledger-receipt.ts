import { IDEMPOTENCY_CONFLICT_CODE, LedgerError, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { MarketLedger } from '../ledger-client.js';
import { MarketError } from '../vendor-service.js';

const mismatch = () => new MarketError('Ledger receipt does not match this purchase', 'market.purchase_receipt_mismatch');

/**
 * The posted transaction is this request: same key, module, reason, meta and legs. Each leg's account id is read from
 * the ledger by its ref, so a receipt for other accounts never passes.
 */
export async function requireMatchingReceipt(ledger: Pick<MarketLedger, 'balance'>, tx: LedgerTx, request: PostRequest): Promise<void> {
  if (
    !tx.id ||
    tx.idempotencyKey !== request.idempotencyKey ||
    tx.module !== request.module ||
    tx.reason !== request.reason ||
    Object.entries(request.meta ?? {}).some(([key, value]) => tx.meta[key] !== value) ||
    tx.entries.length !== request.entries.length
  ) {
    throw mismatch();
  }
  const expected = await Promise.all(
    request.entries.map(async (entry) => ({
      accountId: (await ledger.balance(entry.account)).accountId,
      assetId: entry.account.assetId,
      direction: entry.direction,
      amount: entry.amount,
    })),
  );
  const actual = [...tx.entries];
  for (const entry of expected) {
    const at = actual.findIndex(
      (posted) =>
        posted.accountId === entry.accountId &&
        posted.assetId === entry.assetId &&
        posted.direction === entry.direction &&
        posted.amount === entry.amount,
    );
    if (at < 0) throw mismatch();
    actual.splice(at, 1);
  }
}

/**
 * The post the ledger's door builds for this call: the request a receipt is checked against. It is built with the door's
 * own builder, so it is exactly what the ledger books.
 */
export function marketPost(call: PostRecipeCall): PostRequest {
  return postRecipeRequest(call).request;
}

/** The reply for a ledger refusal, keyed by its code: too little balance is the caller's own error, else `market.insufficient_funds`. */
const REFUSAL_WORDS: Readonly<Record<string, ((options: { insufficient?: () => Error }) => Error) | undefined>> = {
  'ledger.insufficient_funds': (options) =>
    options.insufficient?.() ?? new MarketError('Insufficient balance for this purchase', 'market.insufficient_funds'),
};

/**
 * Name one recipe on the ledger's `postRecipe` door and prove the receipt. A reused key with another body
 * (`ledger.idempotency_conflict`) and a receipt for other terms are both `market.purchase_receipt_mismatch`; too little balance is `market.insufficient_funds`, or
 * the caller's own error where the short account is not the buyer's (a held pot). A retry under the same key and body
 * gets the original transaction back, so a lost reply is recovered by posting again.
 */
export async function postWithReceipt(
  ledger: MarketLedger,
  call: PostRecipeCall,
  options: { insufficient?: () => Error } = {},
): Promise<LedgerTx> {
  const request = marketPost(call);
  const tx = await ledger.postRecipe(call).catch((error: unknown) => {
    if (error instanceof LedgerError && error.code === IDEMPOTENCY_CONFLICT_CODE) throw mismatch();
    // Words only: every caller keeps its claim on any error, so the code picks the reply and never what is booked.
    const word = error instanceof LedgerError ? REFUSAL_WORDS[error.code] : undefined;
    if (word) throw word(options);
    throw error;
  });
  // Older clients return the original receipt even when this key was used with different terms.
  if (tx.entries.length > 0) await requireMatchingReceipt(ledger, tx, request);
  return tx;
}
