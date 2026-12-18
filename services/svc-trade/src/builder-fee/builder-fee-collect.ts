import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { ledgerRefusalCode } from './builder-fee-poster.js';

export interface BuilderFeeClaim {
  readonly claimId: string;
  readonly builder: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly claimedAt: Date;
}

export interface BuilderFeeClaimReader {
  readonly venueId: string;
  claims(builder: string): Promise<readonly BuilderFeeClaim[]>;
}

export interface BuilderFeeCollectDeps {
  readonly reader: BuilderFeeClaimReader | null;
  readonly builder: string;
  readonly ledger: RecipePoster;
}

export type BuilderFeeCollectRun =
  | { readonly status: 'waiting'; readonly reason: 'trade.builder_fee_claim_read_missing' | 'trade.builder_address_unset' }
  | {
      readonly status: 'ran';
      readonly venueId: string;
      readonly read: number;
      readonly posted: number;
      readonly notOurs: number;
      readonly refused: readonly { readonly claimId: string; readonly code: string }[];
    };

export async function collectBuilderFees(deps: BuilderFeeCollectDeps): Promise<BuilderFeeCollectRun> {
  const builder = deps.builder.trim().toLowerCase();
  if (builder === '') return { status: 'waiting', reason: 'trade.builder_address_unset' };
  if (deps.reader === null) return { status: 'waiting', reason: 'trade.builder_fee_claim_read_missing' };
  const venueId = deps.reader.venueId;
  const claims = await deps.reader.claims(builder);
  let posted = 0;
  let notOurs = 0;
  const refused: { claimId: string; code: string }[] = [];
  for (const claim of claims) {
    if (claim.builder.trim().toLowerCase() !== builder) {
      notOurs += 1;
      continue;
    }
    try {
      await deps.ledger.postRecipe({
        recipe: 'builderFeeReceive',
        input: { venueId, claimId: claim.claimId, assetId: claim.assetId, amount: formatAmount(claim.amount) },
      });
      posted += 1;
    } catch (error) {
      const code = ledgerRefusalCode(error);
      if (code === null) throw error;
      refused.push({ claimId: claim.claimId, code });
    }
  }
  return { status: 'ran', venueId, read: claims.length, posted, notOurs, refused };
}
