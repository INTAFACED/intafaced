import { IDEMPOTENCY_CONFLICT_CODE, LedgerError, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { MarketLedger } from '../ledger-client.js';
import { MarketError } from '../vendor-service.js';

const mismatch = () => new MarketError('Ledger receipt does not match this purchase', 'market.purchase_receipt_mismatch');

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

export function marketPost(call: PostRecipeCall): PostRequest {
  return postRecipeRequest(call).request;
}

const REFUSAL_WORDS: Readonly<Record<string, ((options: { insufficient?: () => Error }) => Error) | undefined>> = {
  'ledger.insufficient_funds': (options) =>
    options.insufficient?.() ?? new MarketError('Insufficient balance for this purchase', 'market.insufficient_funds'),
};

export async function postWithReceipt(
  ledger: MarketLedger,
  call: PostRecipeCall,
  options: { insufficient?: () => Error } = {},
): Promise<LedgerTx> {
  const request = marketPost(call);
  const tx = await ledger.postRecipe(call).catch((error: unknown) => {
    if (error instanceof LedgerError && error.code === IDEMPOTENCY_CONFLICT_CODE) throw mismatch();
    const word = error instanceof LedgerError ? REFUSAL_WORDS[error.code] : undefined;
    if (word) throw word(options);
    throw error;
  });
  if (tx.entries.length > 0) await requireMatchingReceipt(ledger, tx, request);
  return tx;
}
