import type { MemoryLedger } from '@intafaced/ledger-client';
import { createHttpRecipePoster, recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export type CampaignsLedger = RecipePoster;

export function campaignsLedgerOver(ledger: Pick<MemoryLedger, 'post'>): CampaignsLedger {
  return recipePosterOver(ledger);
}

const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;
export const POST_DEADLINE_SECONDS = Math.ceil(POST_BUDGET.deadlineMs / 1000) + 5;

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): CampaignsLedger {
  const writer = createHttpRecipePoster({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-campaigns', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
    ...POST_BUDGET,
  });
  return { postRecipe: (call) => writer.postRecipe(call) };
}
