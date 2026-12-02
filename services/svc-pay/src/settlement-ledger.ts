import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';

export type SettlementDestinationKind = 'bank' | 'crypto';

export interface SettlementLedgerInput {
  settlementId: string;
  payoutAttempt: number;
  merchantId: string;
  assetId: string;
  amount: Amount;
  railId: string;
  destinationKind: string;
}

export interface SettlementLedgerPlan {
  withdrawalId: string;
  destinationKind: SettlementDestinationKind;
  holdKey: string;
  hold: PostRecipeCall;
  settle: PostRecipeCall;
  reverse: PostRecipeCall;
}

/**
 * Builds the ledger side of a bank-or-crypto settlement payout.
 *
 * Both destinations have the same balance movement: merchant proceeds → a
 * purpose-keyed hold on that same owner → the selected rail boundary, or back
 * to proceeds if the rail refuses. The rail adapter owns the bank/chain
 * difference. This function composes the proceeds payout trio on the
 * `postRecipe` door, not the personal `withdrawHold` recipes (those debit
 * `userAvailable`).
 */
export function settlementLedgerPlan(input: SettlementLedgerInput): SettlementLedgerPlan {
  if (input.destinationKind !== 'bank' && input.destinationKind !== 'crypto') {
    throw new Error(`Settlement destination kind '${input.destinationKind}' is unsupported — expected bank or crypto`);
  }

  const withdrawalId = `${input.settlementId}:${input.payoutAttempt}`;
  const payout = {
    merchantId: input.merchantId,
    assetId: input.assetId,
    amount: formatAmount(input.amount),
    rail: input.railId,
    withdrawalId,
  };
  const hold: PostRecipeCall = { recipe: 'merchantProceedsPayoutHold', input: payout };

  return {
    withdrawalId,
    destinationKind: input.destinationKind,
    holdKey: postRecipeRequest(hold).request.idempotencyKey,
    hold,
    settle: { recipe: 'merchantProceedsPayoutSettle', input: payout },
    reverse: { recipe: 'merchantProceedsPayoutReverse', input: payout },
  };
}
