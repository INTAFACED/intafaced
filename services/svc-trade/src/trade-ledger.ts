import type { LedgerClient } from '@intafaced/ledger-client';
import { recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';

/**
 * svc-trade's ledger: the shared client, and the ledger's `postRecipe` door on the same signed transport and budget.
 * The builder fees and the own-funds sweep name their recipe there (`builderFeeEarn`, `builderFeeReceive`,
 * `ownFundsMove`), and so does the copy fee share (`sweepFeesToRewards`, `rewardPay`, `feeShareBudgetFund`, `feeShareOwe`),
 * and so do OTC settle and the seed book (`orderHold`, `marketMakerOrderHold`, `marketMakerOrderHoldRelease`,
 * `marketMakerMakerFill`), and so does Convert settle (those four and `orderHoldRelease`), and so does the futures
 * insurance top-up (`futuresInsuranceTopup`), and so does the futures payout (`futuresRealizeProfit`), and so do the futures close legs (`futuresRealizeLoss`,
 * `futuresMarginRelease`), and so do the spot holds (`orderHold`, `orderHoldRelease`, `buybackOrderHold`,
 * `buybackOrderHoldRelease`, each naming who placed it), and so do the spot fills (`tradeFill`, `tradeFillMakerRebate`,
 * `buybackTakerFill` and the house maker's `marketMakerMakerFill`, each naming who placed each side), and so does a spot
 * fee paid in the token (`feeCharge` in its token mode, naming who placed the order); the ledger builds the post.
 * Their deps take a `RecipePoster`, so a raw post does not compile in them. Kept apart from `ledger-client.ts`, which
 * installs the pre-trade credit check when imported: a test that only wraps a ledger must not change which limits apply.
 */
export type TradeLedger = LedgerClient & RecipePoster;

/**
 * A ledger given the `postRecipe` door in process (the in-memory ledger in tests): the door builds each call with the
 * same builder the server runs, then hands it to this ledger's `post`, so a test books what the door books. The ledger
 * keeps every method it had.
 */
export function tradeLedgerOver<L extends Pick<LedgerClient, 'post'>>(ledger: L): L & RecipePoster {
  return Object.assign(ledger, recipePosterOver(ledger));
}
