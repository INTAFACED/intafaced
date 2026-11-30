import type { LedgerClient } from '@intafaced/ledger-client';
import { createHttpRecipePoster, recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

/**
 * What svc-campaigns asks of svc-ledger: every movement by its recipe's name on the `postRecipe` door, and the ledger
 * builds the post. It names `rewardPay` (a claimed task reward, from the one reward pot), `sweepFeesToRewards` (an
 * approved pot funding), the locked reward recipes (`campaignRewardLock`, `campaignRewardUnlock`,
 * `campaignRewardForfeit`), and the launch path's (`campaignBudgetFund`, `rewardOwe`, `rewardPayOut`, `rewardReclaim`).
 * There is no raw `post` here, and no read: svc-campaigns reads nothing back from the ledger. No database transaction
 * is open around a post (`payouts.ts`).
 */
export type CampaignsLedger = RecipePoster;

/** The same door in process, over any ledger (the in-memory one in tests): it books what the door books. */
export function campaignsLedgerOver(ledger: Pick<LedgerClient, 'post'>): CampaignsLedger {
  return recipePosterOver(ledger);
}

/**
 * postRecipe: 10s per attempt, 2 retries, 25s for the whole call. Retrying is safe: the key is the recipe's business key,
 * built from the intent's terms, which are written before the first call, so a retry carries the same body and the
 * ledger answers it with the original transaction.
 */
const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;
/** No post through this client is still waiting after this long: the reconciler takes a `posting` row only past it. */
export const POST_DEADLINE_SECONDS = Math.ceil(POST_BUDGET.deadlineMs / 1000) + 5;

/** svc-campaigns' client for svc-ledger's `postRecipe` door, on the shared transport, signed as `svc-campaigns`. */
export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
): CampaignsLedger {
  const writer = createHttpRecipePoster({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-campaigns', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
    ...POST_BUDGET,
  });
  return { postRecipe: (call) => writer.postRecipe(call) };
}
