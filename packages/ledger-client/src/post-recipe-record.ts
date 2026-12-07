import { z } from 'zod';
import { isRecord } from '@intafaced/contracts/guards';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { MoneyError, parseAmount, parseUnboundedAmount, sum } from './money.js';
import { rewardsEngine } from './accounts.js';
import { recipes, type RecipeName } from './recipes/index.js';
import { BANK_TRANSFER_KEY_SPACES } from './recipes/bank.js';
import { CAMPAIGN_REWARD_KEY_MAX } from './recipes/campaign-lock.js';
import { REWARD_ASSET, REWARD_CEILING_EXCEEDED_CODE, REWARD_CEILING_UNSET_CODE } from './recipes/reward-owed.js';
import { FEE_SHARE_EXCEEDED_CODE, FEE_SHARE_OVER_CLAIM_CODE, FEE_SHARE_RATE_UNSET_CODE } from './recipes/fee-share-owed.js';
import { MERCHANT_FEE_UNSET_CODE } from './recipes/merchant-fee.js';
import { PARTNER_FEE_RATE_UNSET_CODE } from './recipes/partner-fee.js';
import { LedgerError, type PostRequest } from './types.js';

/**
 * svc-ledger's `postRecipe` door: a service names a recipe and gives that recipe's business inputs, and the ledger builds
 * the post itself with the recipe from this package, then books it through exactly the pipeline `/trpc/post` runs (caller
 * binding, recipe gate, idempotency, freeze, custody switch). A caller in another language (a Rust port) never assembles
 * ledger entries: the legs live only here (floor rule 1).
 *
 * Kept with the ledger's own types (here, not in contracts, so contracts never depends on the money package), as
 * `history-page-record.ts` is. svc-ledger serves it (`s2s-http.ts`); callers reach it through `createHttpRecipePoster`.
 *
 * On the wire every amount is a decimal string and every bigint counter a decimal string of digits; the door turns them
 * into the recipe's `bigint`s. The idempotency key is the recipe's own business key, built from the inputs, so the same
 * inputs are the same key and the same body: a retry books nothing twice, and the same key with a different body is
 * refused (`ledger.idempotency_conflict`) as on `/trpc/post`.
 *
 * Adding a recipe to the door is one entry in `RECIPE_DOORS` (its inputs' wire shape and the conversion to its bigints),
 * its line in `postRecipeInput`, and its grant in the ledger gate's `gate/caller-allowlist.ts`. On the door now: svc-academy's two
 * recipes, svc-agents' usage charge (`feeCharge` in its asset mode, `chargeEarn`, `chargeCollect`), svc-trade's spot fee paid in the
 * token (`feeCharge` in its token mode), and svc-bank's
 * transfer (`bankTransfer`, every key space), its holds on received funds (`payReceivedHold`, `payReceivedRelease`,
 * `payReceivedReturn`), its earn pools (`earnDeposit`, `earnWithdraw`, `earnPoolFund`, `earnInterest`), its loans
 * (`loanCollateralLock`, `loanCollateralRelease`, `loanDraw`, `loanRepay`, `loanReserveFund`, `loanLiquidate`,
 * `loanBadDebt`), its business approvals and payroll (`businessApprovalHold`, `businessApprovalRelease`,
 * `businessApprovalSettle`, `businessPayroll`), its ramps and card holds (`deposit`, `withdrawHold`, `withdrawSettle`,
 * `withdrawReverse`) and its card cashback (`rewardPay`, `sweepFeesToRewards`); and svc-identity's affiliate payout
 * (`sweepFeesToRewards` from the fee's own module, then `rewardPay`); and svc-ops' staff holds (`staffHoldPlace`,
 * `staffHoldRelease`, `staffHoldConfirm`); and svc-token's staking, burn and emission (`stake`, `unstake`, `burn` from the
 * rewards engine, `mintEmission` into it), beside its yield (`sweepFeesToRewards`, `rewardPay`); and svc-campaigns' rewards
 * (`rewardPay`, `sweepFeesToRewards`, the locked reward's `campaignRewardLock`, `campaignRewardUnlock` and
 * `campaignRewardForfeit`, and the launch path's `campaignBudgetFund`, `rewardOwe`, `rewardPayOut` and `rewardReclaim`).
 * `rewardOwe` refuses with the reward ceiling's own codes (`ledger.reward_ceiling_unset`, `ledger.reward_ceiling_exceeded`).
 * And svc-p2p's escrow (`escrowLock`, `escrowRelease`, `escrowRefund`), without a dispute ruling: svc-p2p sends none.
 * And svc-market's purchases: paid through (`marketPurchase`) or held until the refund window ends (`marketPurchaseHold`,
 * `marketPurchaseRefund`, `marketPurchaseRelease`).
 * And svc-pay's ramps: a deposit credited (`deposit`), one the chain took back (`depositReverse`), and a withdrawal's
 * hold, settle and reverse (`withdrawHold`, `withdrawSettle`, `withdrawReverse`), each with the quoted network fee.
 * And svc-pay's chargebacks: the dispute's debit (`chargebackOpen`), the insurance fund's cover (`chargebackShortfall`),
 * a won representment (`chargebackWon`) and the fund's repayment (`chargebackShortfallRecovered`).
 * And svc-pay's FX conversions: the clearing hold and its release (`fxConversionHold`, `fxConversionRelease`), a booked
 * fill and an under-minimum settlement straight onto house inventory (`fxConversion`, `fxConversionReverse`), and a late
 * fill funded from merchant clearing or house inventory (`fxConversionLateFill`).
 * And svc-pay's payment capture, outside-custody fees and refunds: rail capture into clearing (`paymentCapture`),
 * our fee on an outside-custody merchant-wallet or partner-processed payment (`merchantFeeEarn`, `partnerFeeEarn`,
 * refusing `ledger.merchant_fee_unset` and `ledger.partner_fee_rate_unset` while blank), and refunds and their
 * reversals (`paymentRefund`, `paymentRefundReverse`).
 * And svc-pay's settlements, merchant proceeds payouts and returned withdrawals: settling a window from clearing into
 * proceeds and house fees (`merchantSettlement`), holding, settling and reversing a proceeds payout
 * (`merchantProceedsPayoutHold`, `merchantProceedsPayoutSettle`, `merchantProceedsPayoutReverse`), and re-crediting a
 * settled withdrawal that came back from a rail (`withdrawReturned`, bound by svc-ledger to its posted settle).
 * And svc-trade's builder fees: one earned on a venue fill (`builderFeeEarn`), one claim the venue paid us
 * (`builderFeeReceive`), and the collected fees swept from our builder account to our wallet (`ownFundsMove`).
 * And svc-trade's copy fee share: a lead's share of the protocol fee on a follower fill (`sweepFeesToRewards` from `trade`,
 * then `rewardPay`), and a lead's share of our builder fee on a venue copy, set aside from a claim (`feeShareBudgetFund`)
 * and owed to the lead (`feeShareOwe`). Those two refuse with the fee share's own codes (`ledger.fee_share_over_claim`,
 * `ledger.fee_share_rate_unset`, `ledger.fee_share_exceeded`).
 * And svc-trade's house-maker quotes (OTC and the market maker's seed book): the customer's order hold (`orderHold`), the
 * house maker's inventory hold and its release (`marketMakerOrderHold`, `marketMakerOrderHoldRelease`), and the fill
 * where the house maker is the maker (`marketMakerMakerFill`). And Convert's release of the customer's hold when the house
 * cannot cover its side (`orderHoldRelease`). And svc-trade's operator top-up of the futures insurance fund from its trade
 * fees (`futuresInsuranceTopup`). And svc-trade's futures payout: a winner paid from the clearing pot
 * (`futuresRealizeProfit`), now or once the pot holds it, under the same key either way. And svc-trade's futures close
 * legs: a loss into the clearing pot (`futuresRealizeLoss`) and the margin pot's release (`futuresMarginRelease`). And
 * svc-trade's futures margin: a position's lock and top-ups (`futuresMarginLock`, `futuresMarginAdd`) and an order's hold,
 * fill and release (`futuresOrderMarginHold`, `futuresOrderMarginApply`, `futuresOrderMarginRelease`). And svc-trade's
 * funding: one period's payment from a payer position's pot to a payee's available (`futuresFundingPay`). And svc-trade's
 * spot holds: a customer order's hold and its releases (`orderHold`, `orderHoldRelease`), and the token buyback's hold
 * and its release (`buybackOrderHold`, `buybackOrderHoldRelease`). And svc-trade's spot fills: two customers' orders
 * matched on the book (`tradeFill`), the maker's rebate paid from that fill's taker fee (`tradeFillMakerRebate`), and the
 * token buyback taking a customer's resting ask (`buybackTakerFill`).
 *
 * A call may name who placed it (`attribution`: the session id, the API key id, or both; on a fill, one such stamp for
 * the maker and one for the taker): the door writes them into the built post's meta and nothing else, so a caller that
 * stamps its posts never edits a post the recipe built.
 */

/** A positive or zero decimal string, at most 18 places: the recipe refuses zero where it must. */
const AMOUNT = z
  .string()
  .max(64)
  .regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/);
/** A whole number from one, as a decimal string (a bigint counter: the buyer's n-th purchase). */
const COUNTER = z.string().regex(/^[1-9][0-9]{0,18}$/);
const UUID = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const COURSE = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const ASSET = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[^\s]+$/);
const CHAIN_TX = z.string().regex(/^0x[0-9a-f]{64}$/);
const PLACE_ID = z
  .string()
  .max(128)
  .regex(/^[a-z0-9][a-z0-9:_-]*$/);
const PLACE = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('treasury-wallet'), walletId: PLACE_ID }).strict(),
  z.object({ kind: z.literal('venue-builder-account'), venueId: PLACE_ID }).strict(),
  z.object({ kind: z.literal('partner-reserve'), partnerId: PLACE_ID }).strict(),
]);

/** A selling module, as its fee pot names it (`fees:<module>`; `charge.ts` `MODULE_ID`). */
const MODULE = z
  .string()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
/** A sale, usage window or payment id (`charge.ts` `REF`): no spaces, no `:`. */
const REF = z
  .string()
  .max(128)
  .regex(/^[^\s:]+$/);
/** A fee charge's own id: no spaces (a usage window's `agent.usage:<session>:<window>`). */
const CHARGE_ID = z
  .string()
  .max(128)
  .regex(/^[^\s]+$/);
/** The reason a fee charge is booked under: a dotted lower-case code (`agents.usage.metered`). */
const REASON = z
  .string()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);

/**
 * A bank transfer's own id, without spaces: a transfer id, a standing order's id, or a recovery sweep's
 * `<claim>:<account>` (`recoverySweepTransferId`). At most 160, so `bank.transfer.<space>:<id>:<occurrence>` stays
 * within the ledger's 200-character key.
 */
const TRANSFER_ID = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[^\s]+$/);
/** Which firing of a transfer this is: a whole number from zero (`requireOccurrence`), at most ten digits in the key. */
const OCCURRENCE = z.number().int().min(0).max(2_147_483_647);
/** A hold on received funds' own id (svc-bank's hold row), without spaces; its pot `pay:recv:<holdId>` fits the ledger's 128. */
const HOLD_ID = z
  .string()
  .min(1)
  .max(119)
  .regex(/^[^\s]+$/);
/** An asset as the ledger's account names it (at most 16), without spaces. */
const ACCOUNT_ASSET = z
  .string()
  .min(1)
  .max(16)
  .regex(/^[^\s]+$/);
/** A rail's boundary account (`railBoundary`): `rail:<railId>`, a platform id that is never a UUID. */
const RAIL_OWNER = z
  .string()
  .max(128)
  .regex(/^rail:[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
/**
 * An account a bank transfer moves between: a person's or a named space's available balance (`accountForSpace`, an
 * heir's `userAvailable`), or a rail's boundary (`railBoundary`). Never a lock: those have their own recipes.
 */
const BANK_ACCOUNT = z.discriminatedUnion('ownerType', [
  z.object({ ownerType: z.enum(['user', 'subaccount']), ownerId: UUID, assetId: ACCOUNT_ASSET, kind: z.literal('available') }).strict(),
  z.object({ ownerType: z.literal('treasury'), ownerId: RAIL_OWNER, assetId: ACCOUNT_ASSET, kind: z.literal('available') }).strict(),
]);

/**
 * A pool funding's own id (`earnPoolFund`'s `fundingId`: a treasury transfer reference, a window id), as svc-bank's
 * operator door takes it. At most 128, so `bank.earn.fund:<poolId>:<fundingId>` stays within the ledger's 200.
 */
const FUNDING_ID = z.string().min(1).max(128);
/** An accrual's day as it is written (`YYYY-MM-DD`); the recipe refuses a day the calendar does not have (2026-02-31). */
const ACCRUAL_DATE = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);

/** One recipe on the door: its inputs' wire shape, and how they become the registry recipe's own inputs. */
interface RecipeDoor {
  readonly wire: z.ZodObject | z.ZodDiscriminatedUnion;
  /** Parses the wire inputs by `wire` and builds the post with the registry recipe (`recipes.<name>`), never a copy. */
  readonly run: (input: unknown) => PostRequest;
}

function door<S extends z.ZodObject>(wire: S, build: (input: z.output<S>) => PostRequest): RecipeDoor & { readonly wire: z.ZodObject } {
  return { wire, run: (input) => build(wire.parse(input)) };
}

/** The fields both academy recipes take; only the place's side differs. */
const academyFields = { course: COURSE, userId: UUID, n: COUNTER, assetId: ASSET, amount: AMOUNT, paymentId: CHAIN_TX };
const academyPurchaseWire = z.object({ ...academyFields, to: PLACE }).strict();
const academyRefundWire = z.object({ ...academyFields, from: PLACE }).strict();
/**
 * `feeCharge` in either mode, both custodial (refused while the custody layer is off): the asset mode takes a fee in the
 * asset itself (svc-agents' usage charge); the token mode takes the platform token at the payer's stake discount, the
 * recipe rounding the discount in the payer's favour (svc-trade's spot fee paid in the token, `fee-ifc.ts`).
 */
const feeChargeFields = { chargeId: CHARGE_ID, userId: UUID, module: MODULE, reason: REASON.optional() };
const feeChargeWire = z.discriminatedUnion('mode', [
  z.object({ ...feeChargeFields, mode: z.literal('asset'), assetId: ASSET, amount: AMOUNT }).strict(),
  z
    .object({
      ...feeChargeFields,
      mode: z.literal('token'),
      tokenAssetId: ASSET,
      grossTokenAmount: AMOUNT,
      discountBps: z.number().int().min(0).max(9_999),
    })
    .strict(),
]);
/** `chargeEarn`: the price is required here; an unset price never reaches the door (the caller refuses first). */
const chargeEarnWire = z
  .object({
    module: MODULE,
    saleId: REF,
    userId: UUID,
    memberUserId: UUID.optional(),
    assetId: ASSET,
    price: z.object({ perUnit: AMOUNT }).strict(),
    units: COUNTER,
  })
  .strict();
const chargeCollectWire = z.object({ module: MODULE, userId: UUID, to: PLACE, paymentId: REF, assetId: ASSET, amount: AMOUNT }).strict();
/**
 * `bankTransfer`: the two accounts as svc-bank resolves them (`accountForSpace`, a rail boundary, an heir), every key
 * space named (the legacy shared `bank.transfer:` key is not on the door), and the kind that goes with it.
 */
const bankTransferWire = z
  .object({
    transferId: TRANSFER_ID,
    occurrence: OCCURRENCE,
    from: BANK_ACCOUNT,
    to: BANK_ACCOUNT,
    amount: AMOUNT,
    kind: z.enum(['manual', 'scheduled']),
    keySpace: z.enum(BANK_TRANSFER_KEY_SPACES),
  })
  .strict();
const receivedHoldFields = { holdId: HOLD_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT };
const payReceivedHoldWire = z.object(receivedHoldFields).strict();
/** A release or a return moves the whole hold: the amount the hold was placed for is sent beside it (RH-2). */
const payReceivedReleaseWire = z.object({ ...receivedHoldFields, heldAmount: AMOUNT }).strict();
const payReceivedReturnWire = z.object({ ...receivedHoldFields, heldAmount: AMOUNT, payerUserId: UUID }).strict();
/**
 * `earnDeposit` and `earnWithdraw`: one position (`bank.earn_positions.id`) in one pool (`bank.earn_pools.id`), its
 * owner and the principal. The stake pot `bank:earn:<positionId>` is the recipe's.
 */
const earnPositionWire = z.object({ positionId: UUID, poolId: UUID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** `earnPoolFund` from the bank's own fee revenue: svc-bank never names another source, so `from` is not on the wire. */
const earnPoolFundWire = z.object({ poolId: UUID, fundingId: FUNDING_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** `earnInterest`: one pool's day, one payout a person; the recipe refuses an empty list and a zero payout. */
const earnInterestWire = z
  .object({
    poolId: UUID,
    date: ACCRUAL_DATE,
    assetId: ACCOUNT_ASSET,
    payouts: z.array(z.object({ userId: UUID, amount: AMOUNT }).strict()),
  })
  .strict();

/** Which lock, release, repayment or liquidation rung of one loan this is: a whole number from zero (`requireSequence`). */
const SEQUENCE = z.number().int().min(0).max(2_147_483_647);
/**
 * `loanCollateralLock` and `loanCollateralRelease`: one loan (`bank.loans.id`), its borrower, the pledged asset and the
 * n-th lock or release. The pot is the borrower's own `collateral`, purpose `loan:<loanId>`.
 */
const loanCollateralWire = z
  .object({ loanId: UUID, userId: UUID, collateralAssetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
/** `loanDraw`: the one draw of a loan's principal from the lending reserve. */
const loanDrawWire = z.object({ loanId: UUID, userId: UUID, debtAssetId: ACCOUNT_ASSET, principal: AMOUNT }).strict();
/** `loanRepay`: principal back to the reserve, interest to the bank's revenue; either may be zero, not both. */
const loanRepayWire = z
  .object({ loanId: UUID, userId: UUID, debtAssetId: ACCOUNT_ASSET, principal: AMOUNT, interest: AMOUNT, sequence: SEQUENCE })
  .strict();
/** `loanReserveFund` from the bank's own fee revenue: svc-bank never names another source, so `from` is not on the wire. */
const loanReserveFundWire = z.object({ fundingId: FUNDING_ID, debtAssetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/**
 * A liquidation's buyer, as svc-bank's venue names it today: the house market maker's available balance
 * (`marketMaker(assetId)`). A taker's accounts are not on the door until svc-bank sends one.
 */
const MARKET_MAKER = z
  .object({ ownerType: z.literal('house'), ownerId: z.literal('market-maker'), assetId: ACCOUNT_ASSET, kind: z.literal('available') })
  .strict();
/** `loanLiquidate`: one rung of the ladder, seized, sold and repaid in one post. */
const loanLiquidateWire = z
  .object({
    loanId: UUID,
    userId: UUID,
    tranche: SEQUENCE,
    collateralAssetId: ACCOUNT_ASSET,
    collateralSold: AMOUNT,
    debtAssetId: ACCOUNT_ASSET,
    proceeds: AMOUNT,
    principalRepaid: AMOUNT,
    interestRepaid: AMOUNT,
    penalty: AMOUNT,
    surplusToBorrower: AMOUNT,
    buyer: z.object({ collateralTo: MARKET_MAKER, proceedsFrom: MARKET_MAKER }).strict(),
    markPrice: AMOUNT,
  })
  .strict();
/** `loanBadDebt`: the shortfall the insurance fund covers, once per loan. */
const loanBadDebtWire = z.object({ loanId: UUID, debtAssetId: ACCOUNT_ASSET, shortfall: AMOUNT }).strict();

/** A business space's available balance as svc-bank resolves it (`ledgerAccount`): the owner's own, or a named space's. */
const SPACE_ACCOUNT = z
  .object({ ownerType: z.enum(['user', 'subaccount']), ownerId: UUID, assetId: ACCOUNT_ASSET, kind: z.literal('available') })
  .strict();
/** `businessApprovalHold` and `businessApprovalRelease`: one approval (`bank.business_approvals.id`) on its debit space. */
const businessApprovalHoldWire = z.object({ approvalId: UUID, from: SPACE_ACCOUNT, amount: AMOUNT }).strict();
/** `businessApprovalSettle`: the approval's hold to the destination space. */
const businessApprovalSettleWire = z.object({ approvalId: UUID, from: SPACE_ACCOUNT, to: SPACE_ACCOUNT, amount: AMOUNT }).strict();
/** A payroll run's id as the client sends it (`z.string().guid()` on svc-bank's call): either case. */
const PAYROLL_ID = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
/** `businessPayroll`: every recipient paid in one post, or none. */
const businessPayrollWire = z
  .object({
    payrollId: PAYROLL_ID,
    from: SPACE_ACCOUNT,
    recipients: z.array(z.object({ to: SPACE_ACCOUNT, amount: AMOUNT }).strict()),
  })
  .strict();

/** A rail's own id (`railBoundary`), as `rail:<rail>` fits the ledger's 128: `bank-crypto-ledger`, a card issuer. */
const RAIL = z
  .string()
  .max(123)
  .regex(/^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
/** A rail's own reference for a deposit, as svc-bank's operator door takes it (1 to 256). */
const RAIL_REF = z.string().min(1).max(256);
/** `deposit` as svc-bank and svc-pay book it: no sub-account and no unconfirmed deposit on the wire. */
const depositWire = z.object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, railRef: RAIL_REF }).strict();
/** A reversed deposit's own id without spaces (svc-pay's `<rail>:<railRef>`); `deposit.reverse:<id>` fits the ledger's 200. */
const DEPOSIT_ID = z
  .string()
  .min(1)
  .max(184)
  .regex(/^[^\s]+$/);
/** `depositReverse` as svc-pay books it (a chain reorg or a deposit the chain took back): the deposit's own fields and its id. */
const depositReverseWire = z
  .object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, railRef: RAIL_REF, depositId: DEPOSIT_ID })
  .strict();
/** A withdrawal's own id without spaces (a ramp row, a card authorisation, `cash-out:<id>`); `withdraw:<id>` fits the ledger's 128. */
const WITHDRAWAL_ID = z
  .string()
  .min(1)
  .max(119)
  .regex(/^[^\s]+$/);
/**
 * `withdrawHold`, `withdrawSettle` and `withdrawReverse` as svc-bank and svc-pay book them. svc-pay's carry the network fee
 * the person was quoted (`fee`, on top of `amount`); absent or zero is no fee leg, as the recipe reads it. svc-bank's
 * holds carry none.
 */
const withdrawWire = z
  .object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, withdrawalId: WITHDRAWAL_ID, fee: AMOUNT.optional() })
  .strict();
/**
 * `withdrawReturned`: a settled withdrawal whose funds came back from the rail, back to the person's available balance.
 * Carries no `fee` (what comes back is what went to the rail; the fee never left). svc-ledger's door binds it to the
 * posted `withdraw.settle:<withdrawalId>`.
 */
const withdrawReturnedWire = z
  .object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, withdrawalId: WITHDRAWAL_ID })
  .strict();
/** The recipe's `WithdrawInput` from the wire: the fee, when sent, parsed like the amount; the hold (both) must fit the book. */
const withdrawInput = (i: z.infer<typeof withdrawWire>) => {
  const { fee, ...rest } = i;
  const amount = parseAmount(i.amount);
  if (fee === undefined) return { ...rest, amount };
  const parsedFee = parseAmount(fee);
  parseAmount(sum([amount, parsedFee]));
  return { ...rest, amount, fee: parsedFee };
};
/**
 * A rail's own dispute id (`RailEvent.disputeId`), the business key of every chargeback post. Bounded so
 * `pay.chargeback.open:<id>` fits the ledger's 200; a longer key (the recovery's) is refused by the post's own bound.
 */
const DISPUTE_ID = z.string().min(1).max(180);
/** The disputed payment's id, recorded in the chargeback's meta only: no spaces. */
const PAYMENT_REF = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
/** A merchant's id, as its pots name it (`pay:clearing:<id>`, `pay:proceeds:<id>`) within the ledger's 128. */
const MERCHANT_ID = z
  .string()
  .max(114)
  .regex(/^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
const chargebackFields = { disputeId: DISPUTE_ID, paymentId: PAYMENT_REF, merchantId: MERCHANT_ID, assetId: ACCOUNT_ASSET, rail: RAIL };
/**
 * `chargebackOpen` and `chargebackWon` as svc-pay books them (`chargeback-ledger.ts`): the two merchant legs, and the
 * settled leg's pot (omitted is proceeds; `user` is the owner's available, `merchantUserId`).
 */
const chargebackWire = z
  .object({
    ...chargebackFields,
    merchantUserId: UUID,
    fromClearing: AMOUNT,
    fromMerchantBalance: AMOUNT,
    settledPot: z.enum(['proceeds', 'user']).optional(),
  })
  .strict();
/** The recipe's `ChargebackInput` from the wire: both legs parsed, and their total must fit the book. */
const chargebackInput = (i: z.infer<typeof chargebackWire>) => {
  const fromClearing = parseAmount(i.fromClearing);
  const fromMerchantBalance = parseAmount(i.fromMerchantBalance);
  parseAmount(sum([fromClearing, fromMerchantBalance]));
  return { ...i, fromClearing, fromMerchantBalance };
};
/** `chargebackShortfall` and `chargebackShortfallRecovered`: the part the insurance fund covers, and its repayment. */
const chargebackShortfallWire = z.object({ ...chargebackFields, amount: AMOUNT }).strict();
/**
 * A conversion order's own id without spaces (svc-pay's order UUID, or an orphan hold's purpose suffix);
 * `conversion:<id>` fits the ledger's 128-character purpose, and `pay.conversion.release:<id>:<seq>` fits its 200-character key.
 */
const CONVERSION_ID = z
  .string()
  .min(1)
  .max(117)
  .regex(/^[^\s]+$/);
/** A conversion venue's id (`venueBoundary`), as `venue:<venueId>` fits the ledger's 128 (`binance-spot`, `BINANCE`). */
const FX_VENUE_ID = z
  .string()
  .max(122)
  .regex(/^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
/** A late-fill audit row's own id without spaces; `pay.conversion.late:<auditId>` fits the ledger's 200-character key. */
const CONVERSION_AUDIT_ID = z
  .string()
  .min(1)
  .max(180)
  .regex(/^[^\s]+$/);
const fxConversionHoldFields = {
  conversionId: CONVERSION_ID,
  merchantId: MERCHANT_ID,
  fromAsset: ACCOUNT_ASSET,
  amount: AMOUNT,
};
/** `fxConversionHold`: merchant clearing reserved in `conversion:<conversionId>` before a venue call. */
const fxConversionHoldWire = z.object(fxConversionHoldFields).strict();
/** `fxConversionRelease`: reserved clearing returned when the venue did not fill it (`sequence` separates partial/full releases). */
const fxConversionReleaseWire = z.object({ ...fxConversionHoldFields, sequence: OCCURRENCE.optional() }).strict();
const fxConversionFields = {
  conversionId: CONVERSION_ID,
  merchantId: MERCHANT_ID,
  merchantUserId: UUID,
  venueId: FX_VENUE_ID,
  fromAsset: ACCOUNT_ASSET,
  toAsset: ACCOUNT_ASSET,
  fromAmount: AMOUNT,
  toAmount: AMOUNT,
  feeAmount: AMOUNT,
  spreadAmount: AMOUNT,
};
/** `fxConversion` and `fxConversionReverse`: a booked fill from the hold, or an under-minimum fill settled straight onto house inventory. */
const fxConversionWire = z.object(fxConversionFields).strict();
/** The recipe's `FxConversionInput` from the wire: all amounts parsed, and `grossTo` (`to + fee + spread`) must fit the book. */
const fxConversionInput = (i: z.infer<typeof fxConversionWire>) => {
  const fromAmount = parseAmount(i.fromAmount);
  const toAmount = parseAmount(i.toAmount);
  const feeAmount = parseAmount(i.feeAmount);
  const spreadAmount = parseAmount(i.spreadAmount);
  parseAmount(sum([toAmount, feeAmount, spreadAmount]));
  return { ...i, fromAmount, toAmount, feeAmount, spreadAmount };
};
/** `fxConversionLateFill`: a late venue fill after the hold was released, funded from merchant clearing or house inventory. */
const fxConversionLateFillWire = z
  .object({ ...fxConversionFields, auditId: CONVERSION_AUDIT_ID, funding: z.enum(['merchant', 'inventory']) })
  .strict();
/** `paymentCapture`: a rail-captured payment entering merchant clearing (`pay:clearing:<merchantId>`). */
const paymentCaptureWire = z
  .object({
    paymentId: PAYMENT_REF,
    merchantId: MERCHANT_ID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    rail: RAIL,
    railRef: RAIL_REF,
  })
  .strict();
/** The owner's fee rate on an outside-custody payment (bps in 0..10000, or null when blank). */
const FEE_RATE_BPS = z.object({ bps: z.number().int().min(0).max(10_000).nullable() }).strict();
/** `merchantFeeEarn`: our fee earned on a payment to a business's own wallet; blank rate refuses `ledger.merchant_fee_unset`. */
const merchantFeeEarnWire = z
  .object({
    module: MODULE,
    merchantId: UUID,
    paymentId: REF,
    assetId: ACCOUNT_ASSET,
    grossAmount: AMOUNT,
    rate: FEE_RATE_BPS,
  })
  .strict();
/** `partnerFeeEarn`: our fee earned on a partner-processed payment; unset rate refuses `ledger.partner_fee_rate_unset`. */
const partnerFeeEarnWire = z
  .object({
    partnerId: MODULE,
    module: MODULE,
    paymentId: REF,
    assetId: ACCOUNT_ASSET,
    grossAmount: AMOUNT,
    rate: FEE_RATE_BPS,
  })
  .strict();
/**
 * A refund's own business key (caller-supplied or `<paymentId>:<seq>`): bounded like `DISPUTE_ID` (1 to 180); a
 * combined key past the ledger's 200 is refused by the post's own bound.
 */
const REFUND_ID = z.string().min(1).max(180);
/**
 * `paymentRefund` and `paymentRefundReverse`: a refund out of clearing, proceeds, or pre-cutover `userAvailable`
 * (`settledPot: 'user'`), and its reversal when the rail refuses.
 */
const paymentRefundWire = z
  .object({
    refundId: REFUND_ID,
    paymentId: PAYMENT_REF,
    merchantId: MERCHANT_ID,
    merchantUserId: UUID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    rail: RAIL,
    source: z.enum(['clearing', 'settled']),
    settledPot: z.enum(['proceeds', 'user']).optional(),
  })
  .strict();
/**
 * A reward's own id without spaces (`bank.card.cashback:<authorizationId>`, svc-campaigns' stored reward key); `reward:<id>`
 * fits the ledger's 200.
 */
const REWARD_ID = z
  .string()
  .min(1)
  .max(193)
  .regex(/^[^\s]+$/);
/** `rewardPay`: the rewards engine to one person; the reason is the caller's (`bank.card.cashback`). */
const rewardPayWire = z.object({ rewardId: REWARD_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, reason: REASON }).strict();
/** A revenue window's own id without spaces (`bank.card:<windowId>`). */
const WINDOW_ID = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
/**
 * The module whose fee pot a sweep draws on (`fees:<module>`): svc-bank's `bank`, or the module an affiliate commission's
 * fee came from (svc-identity's `AFFILIATE_FEE_SOURCE_MODULE_RE`). At most 32, so `token.fee.sweep:<window>:<module>:<asset>`
 * stays within the ledger's 200-character key.
 */
const FEE_MODULE = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
/** `sweepFeesToRewards`: a module's fee revenue into the rewards engine (svc-bank's cashback, svc-identity's affiliate payout). */
const sweepFeesWire = z.object({ windowId: WINDOW_ID, sourceModule: FEE_MODULE, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/**
 * `merchantSettlement`: a frozen settlement window leaves merchant clearing, the fee (when above zero) lands in house
 * fees, and the net lands in merchant proceeds (`pay:proceeds:<merchantId>`). `merchantUserId` is omitted on the wire:
 * the recipe never credits the owner's personal balance.
 */
const merchantSettlementWire = z
  .object({
    merchantId: MERCHANT_ID,
    window: WINDOW_ID,
    assetId: ACCOUNT_ASSET,
    gross: AMOUNT,
    fee: AMOUNT,
  })
  .strict();
/**
 * `merchantProceedsPayoutHold`, `merchantProceedsPayoutSettle` and `merchantProceedsPayoutReverse`: a merchant payout
 * out of `pay:proceeds:<merchantId>` into its purpose hold (`payout:<withdrawalId>`), then out through the rail or back
 * to proceeds.
 */
const merchantProceedsPayoutWire = z
  .object({
    merchantId: MERCHANT_ID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    rail: RAIL,
    withdrawalId: WITHDRAWAL_ID,
  })
  .strict();

/** A number svc-ops stored before the call (a hold, a release, a confirm attempt): a whole number from one, as text. */
const STAFF_SEQUENCE = z.string().regex(/^[1-9][0-9]{0,18}$/);
/** The second approver's approval (svc-identity's action approval id, 1 to 128); the recipe trims it and refuses it blank. */
const STAFF_APPROVAL_ID = z.string().min(1).max(128);
const staffHoldFields = { holdNo: STAFF_SEQUENCE, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT };
/** `staffHoldPlace`: one customer's available into the hold's own pot `ops:hold:<holdNo>`. */
const staffHoldPlaceWire = z.object(staffHoldFields).strict();
/** `staffHoldRelease`: part or all of a hold back to available, with its cause (a second approver, or the expiry worker). */
const staffHoldReleaseWire = z
  .object({
    ...staffHoldFields,
    releaseNo: STAFF_SEQUENCE,
    cause: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('approval'), approvalId: STAFF_APPROVAL_ID }).strict(),
      /** The stored expiry instant; the recipe holds it to ISO 8601 in UTC. */
      z.object({ kind: z.literal('expiry'), expiresAt: z.string().max(64) }).strict(),
    ]),
  })
  .strict();
/** `staffHoldConfirm`: the whole remainder into the owner-named `ops:hold-confirm:<slug>`; the recipe refuses a part. */
const staffHoldConfirmWire = z
  .object({
    ...staffHoldFields,
    heldRemaining: AMOUNT,
    attempt: STAFF_SEQUENCE,
    approvalId: STAFF_APPROVAL_ID,
    /** The owner's slug; the recipe holds it to lowercase letters, digits and dashes. */
    confirmAccount: z.string().max(64),
  })
  .strict();

/** `stake` and `unstake`: one person's available into (or out of) their stake row's own pot `token:stake:<stakeId>`. */
const stakeWire = z
  .object({ stakeId: UUID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, tier: z.enum(['flex', 'm3', 'm12']) })
  .strict();
/** A buyback run's own id without spaces; `token.burn:<asset>:<runId>` fits the ledger's 200. */
const BURN_RUN_ID = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[^\s]+$/);
/** `burn`: a buyback's tokens from the rewards engine into the burn account, never from any other account. */
const burnWire = z.object({ runId: BURN_RUN_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** `mintEmission`: one epoch's new supply from the mint boundary into the rewards engine, never into any other account. */
const mintEmissionWire = z.object({ epoch: z.number().int().min(0).max(2_147_483_647), assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();

/** svc-campaigns' stored reward key (`task:<campaignId>:<accountId>:once`); the recipe holds its shape. */
const CAMPAIGN_REWARD_KEY = z
  .string()
  .min(1)
  .max(CAMPAIGN_REWARD_KEY_MAX)
  .regex(/^[^\s]+$/);
/** `campaignRewardLock`, `campaignRewardUnlock` and `campaignRewardForfeit`: one reward's own pot `campaigns:lock:<lockId>`. */
const campaignLockWire = z.object({ rewardKey: CAMPAIGN_REWARD_KEY, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** A campaign's stored id; the recipe holds its shape (lowercase, no `:` or `.`). */
const CAMPAIGN_ID = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^\s]+$/);
/** Our decision record's business key for one reward (`campaign:<campaignId>:<reward key>`); the recipe holds its shape. */
const REWARD_DECISION_ID = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\s]+$/);
/** An outside record's id (a decision, a risk case, a chain transaction): the recipe holds it to no spaces or colons. */
const OWN_REFERENCE = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
/** Rewards are owed and paid in USDC only (`reward-owed.ts` `REWARD_ASSET`). */
const REWARD_USDC = z.literal(REWARD_ASSET);
/** `campaignBudgetFund`: the rewards engine into one campaign's budget, under our decision to set it aside. */
const campaignBudgetFundWire = z
  .object({ campaignId: CAMPAIGN_ID, decisionId: OWN_REFERENCE, assetId: REWARD_USDC, amount: AMOUNT })
  .strict();
/**
 * `rewardOwe`: one campaign's budget into what we owe for one reward. The ceiling is the owner's (null: unset, refused) and
 * what is owed so far is read by the caller before this one, as the recipe takes them.
 */
const rewardOweWire = z
  .object({
    campaignId: CAMPAIGN_ID,
    rewardId: REWARD_DECISION_ID,
    userId: UUID,
    kind: z.enum(['reward', 'cashback', 'rebate', 'referral', 'prize']),
    assetId: REWARD_USDC,
    amount: AMOUNT,
    ceiling: z.object({ perCampaign: AMOUNT.nullable(), total: AMOUNT.nullable() }).strict(),
    owedSoFar: z.object({ campaign: AMOUNT, total: AMOUNT }).strict(),
  })
  .strict();
/** `rewardPayOut`: what we owe for one reward, paid from one of our own-funds places to the customer's own wallet. */
const rewardPayOutWire = z
  .object({
    rewardId: REWARD_DECISION_ID,
    from: PLACE,
    toWallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    chainTx: OWN_REFERENCE,
    assetId: REWARD_USDC,
    amount: AMOUNT,
  })
  .strict();
/** `rewardReclaim`: an owed and unpaid reward back to the rewards engine, on a risk case's decision. */
const rewardReclaimWire = z
  .object({ campaignId: CAMPAIGN_ID, rewardId: REWARD_DECISION_ID, caseId: OWN_REFERENCE, assetId: REWARD_USDC, amount: AMOUNT })
  .strict();

/** svc-p2p's trade: its stored id, the seller whose escrow pot it is, the buyer, and the escrowed amount. */
const escrowFields = { tradeId: UUID, sellerId: UUID, buyerId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT };
/** `escrowLock`: the seller's available into the trade's own escrow pot `trade:<tradeId>`. */
const escrowLockWire = z.object(escrowFields).strict();
/** `escrowRelease`: the pot to the buyer, less the trade's own fee (its stored bps; 0 is sent, never left out). */
const escrowReleaseWire = z.object({ ...escrowFields, feeBps: z.number().int().min(0).max(9_999) }).strict();
/** `escrowRefund`: the pot back to the seller, with the trade's stored resolution reason; the recipe refuses a machine one. */
const escrowRefundWire = z.object({ ...escrowFields, resolution: z.string().min(1).max(256) }).strict();

/** svc-market's purchase, as its row stores it: the purchase id (the business key), the listing, the buyer and the asset. */
const marketFields = { purchaseId: UUID, listingId: UUID, buyerId: UUID, assetId: ACCOUNT_ASSET };
/** The house commission the purchase snapshotted, in basis points; a blank commission is never sent as 0. */
const COMMISSION_BPS = z.number().int().min(0).max(9_999);
/** `marketPurchase`: the buyer pays the price; the seller gets it less the commission, the house the commission. */
const marketPurchaseWire = z.object({ ...marketFields, vendorUserId: UUID, price: AMOUNT, commissionBps: COMMISSION_BPS }).strict();
/** `marketPurchaseHold`: the buyer's available into the purchase's own pot `market:purchase:<purchaseId>`. */
const marketPurchaseHoldWire = z.object({ ...marketFields, amount: AMOUNT }).strict();
/** `marketPurchaseRefund`: the pot back to the buyer, under the refund's number (1 for the first). */
const marketPurchaseRefundWire = z
  .object({ ...marketFields, amount: AMOUNT, refundNo: z.number().int().min(1).max(2_147_483_647) })
  .strict();
/** `marketPurchaseRelease`: what is left in the pot to the seller, less the commission; the recipe refuses any remainder. */
const marketPurchaseReleaseWire = z
  .object({
    ...marketFields,
    amount: AMOUNT,
    heldAmount: AMOUNT,
    refundedAmount: AMOUNT,
    vendorUserId: UUID,
    commissionBps: COMMISSION_BPS,
  })
  .strict();

/** A venue as the builder-fee accounts name it (`builder-fee.ts` `VENUE_ID`). */
const VENUE_ID = z
  .string()
  .max(32)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
/** The venue's own id for an account, a fill or a claim (`builder-fee.ts` `VENUE_REF`): no spaces, no `:`. */
const VENUE_REF = z
  .string()
  .max(128)
  .regex(/^[^\s:]+$/);
/** `builderFeeEarn`: our builder fee on one venue fill of one of our users' venue accounts. */
const builderFeeEarnWire = z
  .object({
    venueId: VENUE_ID,
    venueAccount: VENUE_REF,
    fillId: VENUE_REF,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    userId: z
      .string()
      .max(128)
      .regex(/^[^\s]+$/),
  })
  .strict();
/** `builderFeeReceive`: one claim the venue records for our builder address. */
const builderFeeReceiveWire = z.object({ venueId: VENUE_ID, claimId: VENUE_REF, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** One cost of an own-funds move, as its outside record states it (`own-funds.ts` `OwnFundsMoveCost`). */
const OWN_FUNDS_COST = z.object({ kind: z.enum(['venue-withdrawal-fee', 'network-fee']), paidTo: PLACE_ID, amount: AMOUNT }).strict();
/**
 * `ownFundsMove`: our own money from one named place to another, keyed by the outside record of the move. What leaves the
 * source (what arrived and every cost) must fit the book, as every amount the door takes does.
 */
const ownFundsMoveWire = z
  .object({
    from: PLACE,
    to: PLACE,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    reference: OWN_REFERENCE,
    costs: z.array(OWN_FUNDS_COST).max(4).optional(),
  })
  .strict();

/**
 * `feeShareBudgetFund`: collected builder-fee revenue set aside for one venue's fee shares, keyed by the venue's claim that
 * brought it in; never more than that claim (`ledger.fee_share_over_claim`).
 */
const feeShareBudgetFundWire = z
  .object({ venueId: VENUE_ID, claimId: VENUE_REF, assetId: ACCOUNT_ASSET, claimAmount: AMOUNT, amount: AMOUNT })
  .strict();
/**
 * `feeShareOwe`: one venue's fee-share budget into what we owe one lead trader or affiliate for one fill. The rate is the
 * owner's (null: unset, refused `ledger.fee_share_rate_unset`), and what is shared on the fill so far is read by the
 * caller before this one, as the recipe takes them.
 */
const feeShareOweWire = z
  .object({
    venueId: VENUE_ID,
    venueAccount: VENUE_REF,
    fillId: VENUE_REF,
    recipient: z.object({ kind: z.enum(['lead-trader', 'affiliate']), userId: UUID }).strict(),
    assetId: ACCOUNT_ASSET,
    feeEarned: AMOUNT,
    rate: z.object({ bps: z.number().int().min(0).max(10_000).nullable() }).strict(),
    amount: AMOUNT,
    sharedSoFarOnFill: AMOUNT,
  })
  .strict();

/** An order or fill id svc-trade derives (`spot/ids.ts`): a lowercase UUID, so a key never grows past the book's. */
const ORDER_ID = UUID;
/** `orderHold`: one customer's available into the hold for one order (`order:<orderId>`). */
const orderHoldWire = z.object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** `orderHoldRelease`: back out of that hold to the customer's available; the sequence names which release it is. */
const orderHoldReleaseWire = z
  .object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
/** `buybackOrderHold`: the rewards engine's available into its own hold for one buyback IOC order (`order:<orderId>`). */
const buybackOrderHoldWire = z.object({ orderId: ORDER_ID, quoteAsset: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** `buybackOrderHoldRelease`: back out of that hold to the rewards engine; the sequence names which release it is. */
const buybackOrderHoldReleaseWire = z.object({ orderId: ORDER_ID, quoteAsset: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE }).strict();
/** `marketMakerOrderHold`: the house maker's available into the hold for one of its orders. */
const marketMakerOrderHoldWire = z.object({ orderId: ORDER_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** `marketMakerOrderHoldRelease`: back out of that hold; the sequence names which release of the order it is. */
const marketMakerOrderHoldReleaseWire = z
  .object({ orderId: ORDER_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
/** A fee in basis points on one side of a fill: a whole number below the whole. */
const FILL_FEE_BPS = z.number().int().min(0).max(9_999);
/**
 * `marketMakerMakerFill`: a customer takes the house maker's quote. Both sides leave their order holds; each side's fee,
 * rounded up, goes to `trade`'s fee pot. `product: 'convert'` names a Convert quote in the meta only.
 */
const marketMakerMakerFillWire = z
  .object({
    fillId: ORDER_ID,
    takerId: UUID,
    makerOrderId: ORDER_ID,
    takerOrderId: ORDER_ID,
    baseAsset: ACCOUNT_ASSET,
    quoteAsset: ACCOUNT_ASSET,
    qty: AMOUNT,
    quoteAmount: AMOUNT,
    takerSide: z.enum(['buy', 'sell']),
    makerFeeBps: FILL_FEE_BPS,
    takerFeeBps: FILL_FEE_BPS,
    product: z.literal('convert').optional(),
  })
  .strict();
/**
 * `tradeFill`: two customers' orders matched on the book. Each side leaves its own order's hold; each receives what the
 * other paid less its own fee, rounded up into `trade`'s fee pot. A fee that leaves a side nothing is refused.
 */
const tradeFillWire = z
  .object({
    fillId: ORDER_ID,
    makerId: UUID,
    takerId: UUID,
    makerOrderId: ORDER_ID,
    takerOrderId: ORDER_ID,
    baseAsset: ACCOUNT_ASSET,
    quoteAsset: ACCOUNT_ASSET,
    qty: AMOUNT,
    quoteAmount: AMOUNT,
    takerSide: z.enum(['buy', 'sell']),
    makerFeeBps: FILL_FEE_BPS,
    takerFeeBps: FILL_FEE_BPS,
  })
  .strict();
/**
 * `tradeFillMakerRebate`: the fill's own inputs and the maker's rebate rate. Paid from `trade`'s fee pot to the maker,
 * rounded down, below that fill's taker fee; the maker fee must be 0. The ledger books it only against the posted fill.
 */
const tradeFillMakerRebateWire = tradeFillWire.extend({ makerRebateBps: FILL_FEE_BPS }).strict();
/**
 * `buybackTakerFill`: the token buyback's IOC order takes a customer's resting ask. Quote leaves the buyback order's
 * hold to the maker less the maker fee; base leaves the maker's order hold into the rewards engine.
 */
const buybackTakerFillWire = z
  .object({
    fillId: ORDER_ID,
    makerId: UUID,
    makerOrderId: ORDER_ID,
    takerOrderId: ORDER_ID,
    baseAsset: ACCOUNT_ASSET,
    quoteAsset: ACCOUNT_ASSET,
    qty: AMOUNT,
    quoteAmount: AMOUNT,
    makerFeeBps: FILL_FEE_BPS,
  })
  .strict();
/**
 * `futuresInsuranceTopup`: `trade`'s fee pot into the futures insurance fund, keyed by the operator's request id (at most
 * 128, no spaces).
 */
const futuresInsuranceTopupWire = z
  .object({
    topupId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[^\s]+$/),
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
  })
  .strict();
/**
 * `futuresRealizeProfit`: the clearing pot into a winner's available, keyed `futures.profit:<profitId>`. The profit id is
 * the close's, the reduce fill's or the ADL pair's (`<root>:profit`), at most 185 so the key fits the ledger's 200.
 */
const futuresRealizeProfitWire = z
  .object({
    profitId: z
      .string()
      .min(1)
      .max(185)
      .regex(/^[^\s]+$/),
    positionId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[^\s]+$/),
    userId: UUID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
  })
  .strict();

/**
 * `futuresRealizeLoss`: a closed position's loss from its margin pot and, past that, the insurance fund, into the clearing
 * pot, keyed `futures.loss:<lossId>`. The loss id is the close's, the reduce fill's, the tranche's or the ADL pair's
 * (`<root>:loss`), at most 187 so the key fits the ledger's 200. The door takes no sub-account: no caller on it names one.
 */
const futuresRealizeLossWire = z
  .object({
    lossId: z
      .string()
      .min(1)
      .max(187)
      .regex(/^[^\s]+$/),
    positionId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[^\s]+$/),
    userId: UUID,
    assetId: ACCOUNT_ASSET,
    fromMargin: AMOUNT,
    fromInsurance: AMOUNT,
  })
  .strict();
/**
 * `futuresMarginRelease`: a position's margin pot back to its owner's available, and a closing fill's fee, if any, to
 * `trade`'s fee pot in the same post, keyed `futures.margin.release:<positionId>:<releaseId>`. The release id is a
 * sequence (`2`) or a fill's or settlement's own root (`<root>:release`); position id at most 64 and release id at most
 * 112, so the key fits the ledger's 200. The door takes no sub-account: no caller on it names one.
 */
const futuresMarginReleaseWire = z
  .object({
    releaseId: z
      .string()
      .min(1)
      .max(112)
      .regex(/^[^\s]+$/),
    positionId: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[^\s]+$/),
    userId: UUID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    fee: AMOUNT.optional(),
  })
  .strict();
/** A futures position id, no spaces: within `limit` so its key fits the ledger's 200. */
const positionIdText = (limit: number) =>
  z
    .string()
    .min(1)
    .max(limit)
    .regex(/^[^\s]+$/);
/**
 * `futuresMarginLock`: an opening position's margin from its owner's available into the position's pot, keyed
 * `futures.margin.lock:<positionId>`. The door takes no sub-account: no caller on it names one.
 */
const futuresMarginLockWire = z.object({ positionId: positionIdText(128), userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/**
 * `futuresMarginAdd`: more margin into an open position's pot, keyed `futures.margin.add:<positionId>:<sequence>`; the
 * sequence (at least 1) keeps each top-up apart from the opening lock and from each other.
 */
const futuresMarginAddWire = z
  .object({ positionId: positionIdText(128), userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
/** `futuresOrderMarginHold`: a resting futures order's initial margin and fee reserve into its own hold, keyed on the order. */
const futuresOrderMarginHoldWire = z.object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
/** `futuresOrderMarginRelease`: what a done order's hold no longer needs, back to available; the sequence names the release. */
const futuresOrderMarginReleaseWire = z
  .object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
/**
 * `futuresOrderMarginApply`: one fill's margin from the order's hold into the position's pot, and the fill's fee, if any,
 * to `trade`'s fee pot in the same post, keyed `futures.fill:<fillId>`. The fill id is `<marketId>:<sequence>:<positionId>`,
 * at most 187 so the key fits the ledger's 200. The door takes no sub-account and no unused-hold return: no caller on it
 * names either.
 */
const futuresOrderMarginApplyWire = z
  .object({
    orderId: ORDER_ID,
    userId: UUID,
    assetId: ACCOUNT_ASSET,
    positionId: positionIdText(128),
    fillId: z
      .string()
      .min(1)
      .max(187)
      .regex(/^[^\s]+$/),
    amount: AMOUNT,
    fee: AMOUNT.optional(),
  })
  .strict();

/**
 * `futuresFundingPay`: one funding period's payment from the payer position's pot to the payee's available, keyed
 * `futures.funding:<fundingId>`. The funding id is `<periodId>:<payerPositionId>:<payeePositionId>`, at most 184 so the
 * key fits the ledger's 200.
 */
const futuresFundingPayWire = z
  .object({
    fundingId: positionIdText(184),
    payerUserId: UUID,
    payerPositionId: positionIdText(128),
    payeeUserId: UUID,
    payeePositionId: positionIdText(128),
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
  })
  .strict();

/**
 * The recipes the door posts, one entry each, plus its line in `postRecipeInput` below. TypeScript checks each `build`
 * against the recipe's own input type, so a wire shape that drifts from its recipe does not compile.
 */
const RECIPE_DOORS = {
  academyPurchase: door(academyPurchaseWire, (i) => recipes.academyPurchase({ ...i, n: BigInt(i.n), amount: parseAmount(i.amount) })),
  academyPurchaseRefund: door(academyRefundWire, (i) =>
    recipes.academyPurchaseRefund({ ...i, n: BigInt(i.n), amount: parseAmount(i.amount) }),
  ),
  feeCharge: {
    wire: feeChargeWire,
    run: (input) => {
      const i = feeChargeWire.parse(input);
      return recipes.feeCharge(
        i.mode === 'asset' ? { ...i, amount: parseAmount(i.amount) } : { ...i, grossTokenAmount: parseUnboundedAmount(i.grossTokenAmount) },
      );
    },
  },
  chargeEarn: door(chargeEarnWire, (i) => {
    const perUnit = parseAmount(i.price.perUnit);
    const units = BigInt(i.units);
    // The charge the price and the units give must fit the book, as every amount the door takes does.
    parseAmount(perUnit * units);
    return recipes.chargeEarn({ ...i, price: { perUnit }, units });
  }),
  chargeCollect: door(chargeCollectWire, (i) => recipes.chargeCollect({ ...i, amount: parseAmount(i.amount) })),
  bankTransfer: door(bankTransferWire, (i) => recipes.bankTransfer({ ...i, amount: parseAmount(i.amount) })),
  payReceivedHold: door(payReceivedHoldWire, (i) => recipes.payReceivedHold({ ...i, amount: parseAmount(i.amount) })),
  payReceivedRelease: door(payReceivedReleaseWire, (i) =>
    recipes.payReceivedRelease({ ...i, amount: parseAmount(i.amount), heldAmount: parseAmount(i.heldAmount) }),
  ),
  payReceivedReturn: door(payReceivedReturnWire, (i) =>
    recipes.payReceivedReturn({ ...i, amount: parseAmount(i.amount), heldAmount: parseAmount(i.heldAmount) }),
  ),
  earnDeposit: door(earnPositionWire, (i) => recipes.earnDeposit({ ...i, amount: parseAmount(i.amount) })),
  earnWithdraw: door(earnPositionWire, (i) => recipes.earnWithdraw({ ...i, amount: parseAmount(i.amount) })),
  earnPoolFund: door(earnPoolFundWire, (i) => recipes.earnPoolFund({ ...i, amount: parseAmount(i.amount) })),
  earnInterest: door(earnInterestWire, (i) => {
    const payouts = i.payouts.map((p) => ({ userId: p.userId, amount: parseAmount(p.amount) }));
    // The day's total must fit the book, as every amount the door takes does.
    parseAmount(sum(payouts.map((p) => p.amount)));
    return recipes.earnInterest({ ...i, payouts });
  }),
  loanCollateralLock: door(loanCollateralWire, (i) => recipes.loanCollateralLock({ ...i, amount: parseAmount(i.amount) })),
  loanCollateralRelease: door(loanCollateralWire, (i) => recipes.loanCollateralRelease({ ...i, amount: parseAmount(i.amount) })),
  loanDraw: door(loanDrawWire, (i) => recipes.loanDraw({ ...i, principal: parseAmount(i.principal) })),
  loanRepay: door(loanRepayWire, (i) => {
    const principal = parseAmount(i.principal);
    const interest = parseAmount(i.interest);
    // The repayment's total must fit the book, as every amount the door takes does.
    parseAmount(principal + interest);
    return recipes.loanRepay({ ...i, principal, interest });
  }),
  loanReserveFund: door(loanReserveFundWire, (i) => recipes.loanReserveFund({ ...i, amount: parseAmount(i.amount) })),
  loanLiquidate: door(loanLiquidateWire, (i) => {
    const interestRepaid = parseAmount(i.interestRepaid);
    const penalty = parseAmount(i.penalty);
    // The house's share (interest and penalty together) must fit the book.
    parseAmount(interestRepaid + penalty);
    return recipes.loanLiquidate({
      ...i,
      collateralSold: parseAmount(i.collateralSold),
      proceeds: parseAmount(i.proceeds),
      principalRepaid: parseAmount(i.principalRepaid),
      interestRepaid,
      penalty,
      surplusToBorrower: parseAmount(i.surplusToBorrower),
      markPrice: parseAmount(i.markPrice),
    });
  }),
  loanBadDebt: door(loanBadDebtWire, (i) => recipes.loanBadDebt({ ...i, shortfall: parseAmount(i.shortfall) })),
  businessApprovalHold: door(businessApprovalHoldWire, (i) => recipes.businessApprovalHold({ ...i, amount: parseAmount(i.amount) })),
  businessApprovalRelease: door(businessApprovalHoldWire, (i) => recipes.businessApprovalRelease({ ...i, amount: parseAmount(i.amount) })),
  businessApprovalSettle: door(businessApprovalSettleWire, (i) => recipes.businessApprovalSettle({ ...i, amount: parseAmount(i.amount) })),
  businessPayroll: door(businessPayrollWire, (i) => {
    const recipients = i.recipients.map((r) => ({ to: r.to, amount: parseAmount(r.amount) }));
    // The run's total must fit the book, as every amount the door takes does.
    parseAmount(sum(recipients.map((r) => r.amount)));
    return recipes.businessPayroll({ ...i, recipients });
  }),
  deposit: door(depositWire, (i) => recipes.deposit({ ...i, amount: parseAmount(i.amount) })),
  depositReverse: door(depositReverseWire, (i) => recipes.depositReverse({ ...i, amount: parseAmount(i.amount) })),
  withdrawHold: door(withdrawWire, (i) => recipes.withdrawHold(withdrawInput(i))),
  withdrawSettle: door(withdrawWire, (i) => recipes.withdrawSettle(withdrawInput(i))),
  withdrawReverse: door(withdrawWire, (i) => recipes.withdrawReverse(withdrawInput(i))),
  chargebackOpen: door(chargebackWire, (i) => recipes.chargebackOpen(chargebackInput(i))),
  chargebackShortfall: door(chargebackShortfallWire, (i) => recipes.chargebackShortfall({ ...i, amount: parseAmount(i.amount) })),
  chargebackWon: door(chargebackWire, (i) => recipes.chargebackWon(chargebackInput(i))),
  chargebackShortfallRecovered: door(chargebackShortfallWire, (i) =>
    recipes.chargebackShortfallRecovered({ ...i, amount: parseAmount(i.amount) }),
  ),
  fxConversionHold: door(fxConversionHoldWire, (i) => recipes.fxConversionHold({ ...i, amount: parseAmount(i.amount) })),
  fxConversionRelease: door(fxConversionReleaseWire, (i) => recipes.fxConversionRelease({ ...i, amount: parseAmount(i.amount) })),
  fxConversion: door(fxConversionWire, (i) => recipes.fxConversion(fxConversionInput(i))),
  fxConversionReverse: door(fxConversionWire, (i) => recipes.fxConversionReverse(fxConversionInput(i))),
  fxConversionLateFill: door(fxConversionLateFillWire, ({ auditId, funding, ...rest }) =>
    recipes.fxConversionLateFill({ ...fxConversionInput(rest), auditId, funding }),
  ),
  paymentCapture: door(paymentCaptureWire, (i) => recipes.paymentCapture({ ...i, amount: parseAmount(i.amount) })),
  merchantFeeEarn: door(merchantFeeEarnWire, (i) => recipes.merchantFeeEarn({ ...i, grossAmount: parseAmount(i.grossAmount) })),
  partnerFeeEarn: door(partnerFeeEarnWire, (i) => recipes.partnerFeeEarn({ ...i, grossAmount: parseAmount(i.grossAmount) })),
  paymentRefund: door(paymentRefundWire, (i) => recipes.paymentRefund({ ...i, amount: parseAmount(i.amount) })),
  paymentRefundReverse: door(paymentRefundWire, (i) => recipes.paymentRefundReverse({ ...i, amount: parseAmount(i.amount) })),
  merchantSettlement: door(merchantSettlementWire, (i) =>
    recipes.merchantSettlement({ ...i, merchantUserId: i.merchantId, gross: parseAmount(i.gross), fee: parseAmount(i.fee) }),
  ),
  merchantProceedsPayoutHold: door(merchantProceedsPayoutWire, (i) =>
    recipes.merchantProceedsPayoutHold({ ...i, amount: parseAmount(i.amount) }),
  ),
  merchantProceedsPayoutSettle: door(merchantProceedsPayoutWire, (i) =>
    recipes.merchantProceedsPayoutSettle({ ...i, amount: parseAmount(i.amount) }),
  ),
  merchantProceedsPayoutReverse: door(merchantProceedsPayoutWire, (i) =>
    recipes.merchantProceedsPayoutReverse({ ...i, amount: parseAmount(i.amount) }),
  ),
  withdrawReturned: door(withdrawReturnedWire, (i) => recipes.withdrawReturned({ ...i, amount: parseAmount(i.amount) })),
  rewardPay: door(rewardPayWire, (i) => recipes.rewardPay({ ...i, amount: parseAmount(i.amount) })),
  sweepFeesToRewards: door(sweepFeesWire, (i) => recipes.sweepFeesToRewards({ ...i, amount: parseAmount(i.amount) })),
  staffHoldPlace: door(staffHoldPlaceWire, (i) => recipes.staffHoldPlace({ ...i, amount: parseAmount(i.amount) })),
  staffHoldRelease: door(staffHoldReleaseWire, (i) => recipes.staffHoldRelease({ ...i, amount: parseAmount(i.amount) })),
  staffHoldConfirm: door(staffHoldConfirmWire, (i) =>
    recipes.staffHoldConfirm({ ...i, amount: parseAmount(i.amount), heldRemaining: parseAmount(i.heldRemaining) }),
  ),
  stake: door(stakeWire, (i) => recipes.stake({ ...i, amount: parseAmount(i.amount) })),
  unstake: door(stakeWire, (i) => recipes.unstake({ ...i, amount: parseAmount(i.amount) })),
  burn: door(burnWire, (i) => recipes.burn({ ...i, amount: parseAmount(i.amount), from: rewardsEngine(i.assetId) })),
  mintEmission: door(mintEmissionWire, (i) =>
    recipes.mintEmission({ ...i, amount: parseAmount(i.amount), destination: rewardsEngine(i.assetId) }),
  ),
  campaignRewardLock: door(campaignLockWire, (i) => recipes.campaignRewardLock({ ...i, amount: parseAmount(i.amount) })),
  campaignRewardUnlock: door(campaignLockWire, (i) => recipes.campaignRewardUnlock({ ...i, amount: parseAmount(i.amount) })),
  campaignRewardForfeit: door(campaignLockWire, (i) => recipes.campaignRewardForfeit({ ...i, amount: parseAmount(i.amount) })),
  campaignBudgetFund: door(campaignBudgetFundWire, (i) => recipes.campaignBudgetFund({ ...i, amount: parseAmount(i.amount) })),
  rewardOwe: door(rewardOweWire, (i) => {
    const amount = parseAmount(i.amount);
    const owedSoFar = { campaign: parseAmount(i.owedSoFar.campaign), total: parseAmount(i.owedSoFar.total) };
    parseAmount(owedSoFar.campaign + amount);
    parseAmount(owedSoFar.total + amount);
    const ceiling = {
      perCampaign: i.ceiling.perCampaign === null ? null : parseAmount(i.ceiling.perCampaign),
      total: i.ceiling.total === null ? null : parseAmount(i.ceiling.total),
    };
    return recipes.rewardOwe({ ...i, amount, ceiling, owedSoFar });
  }),
  rewardPayOut: door(rewardPayOutWire, (i) => recipes.rewardPayOut({ ...i, amount: parseAmount(i.amount) })),
  rewardReclaim: door(rewardReclaimWire, (i) => recipes.rewardReclaim({ ...i, amount: parseAmount(i.amount) })),
  escrowLock: door(escrowLockWire, (i) => recipes.escrowLock({ ...i, amount: parseAmount(i.amount) })),
  escrowRelease: door(escrowReleaseWire, (i) => recipes.escrowRelease({ ...i, amount: parseAmount(i.amount) })),
  escrowRefund: door(escrowRefundWire, (i) => recipes.escrowRefund({ ...i, amount: parseAmount(i.amount) })),
  marketPurchase: door(marketPurchaseWire, (i) => recipes.marketPurchase({ ...i, price: parseAmount(i.price) })),
  marketPurchaseHold: door(marketPurchaseHoldWire, (i) => recipes.marketPurchaseHold({ ...i, amount: parseAmount(i.amount) })),
  marketPurchaseRefund: door(marketPurchaseRefundWire, (i) => recipes.marketPurchaseRefund({ ...i, amount: parseAmount(i.amount) })),
  marketPurchaseRelease: door(marketPurchaseReleaseWire, (i) =>
    recipes.marketPurchaseRelease({
      ...i,
      amount: parseAmount(i.amount),
      heldAmount: parseAmount(i.heldAmount),
      refundedAmount: parseAmount(i.refundedAmount),
    }),
  ),
  builderFeeEarn: door(builderFeeEarnWire, (i) => recipes.builderFeeEarn({ ...i, amount: parseAmount(i.amount) })),
  builderFeeReceive: door(builderFeeReceiveWire, (i) => recipes.builderFeeReceive({ ...i, amount: parseAmount(i.amount) })),
  ownFundsMove: door(ownFundsMoveWire, ({ costs: sent, ...i }) => {
    const amount = parseAmount(i.amount);
    const costs = sent?.map((c) => ({ ...c, amount: parseAmount(c.amount) }));
    parseAmount(sum([amount, ...(costs ?? []).map((c) => c.amount)]));
    return recipes.ownFundsMove({ ...i, amount, ...(costs === undefined ? {} : { costs }) });
  }),
  feeShareBudgetFund: door(feeShareBudgetFundWire, (i) =>
    recipes.feeShareBudgetFund({ ...i, claimAmount: parseAmount(i.claimAmount), amount: parseAmount(i.amount) }),
  ),
  feeShareOwe: door(feeShareOweWire, (i) => {
    const amount = parseAmount(i.amount);
    const sharedSoFarOnFill = parseAmount(i.sharedSoFarOnFill);
    parseAmount(sharedSoFarOnFill + amount);
    return recipes.feeShareOwe({ ...i, feeEarned: parseAmount(i.feeEarned), amount, sharedSoFarOnFill });
  }),
  orderHold: door(orderHoldWire, (i) => recipes.orderHold({ ...i, amount: parseAmount(i.amount) })),
  orderHoldRelease: door(orderHoldReleaseWire, (i) => recipes.orderHoldRelease({ ...i, amount: parseAmount(i.amount) })),
  marketMakerOrderHold: door(marketMakerOrderHoldWire, (i) => recipes.marketMakerOrderHold({ ...i, amount: parseAmount(i.amount) })),
  marketMakerOrderHoldRelease: door(marketMakerOrderHoldReleaseWire, (i) =>
    recipes.marketMakerOrderHoldRelease({ ...i, amount: parseAmount(i.amount) }),
  ),
  marketMakerMakerFill: door(marketMakerMakerFillWire, ({ product, ...i }) =>
    recipes.marketMakerMakerFill({
      ...i,
      qty: parseAmount(i.qty),
      quoteAmount: parseAmount(i.quoteAmount),
      ...(product === undefined ? {} : { product }),
    }),
  ),
  futuresInsuranceTopup: door(futuresInsuranceTopupWire, (i) => recipes.futuresInsuranceTopup({ ...i, amount: parseAmount(i.amount) })),
  futuresRealizeProfit: door(futuresRealizeProfitWire, (i) => recipes.futuresRealizeProfit({ ...i, amount: parseAmount(i.amount) })),
  futuresRealizeLoss: door(futuresRealizeLossWire, (i) =>
    recipes.futuresRealizeLoss({ ...i, fromMargin: parseAmount(i.fromMargin), fromInsurance: parseAmount(i.fromInsurance) }),
  ),
  futuresMarginRelease: door(futuresMarginReleaseWire, ({ fee, ...i }) =>
    recipes.futuresMarginRelease({ ...i, amount: parseAmount(i.amount), ...(fee === undefined ? {} : { fee: parseAmount(fee) }) }),
  ),
  futuresMarginLock: door(futuresMarginLockWire, (i) => recipes.futuresMarginLock({ ...i, amount: parseAmount(i.amount) })),
  futuresMarginAdd: door(futuresMarginAddWire, (i) => recipes.futuresMarginAdd({ ...i, amount: parseAmount(i.amount) })),
  futuresOrderMarginHold: door(futuresOrderMarginHoldWire, (i) => recipes.futuresOrderMarginHold({ ...i, amount: parseAmount(i.amount) })),
  futuresOrderMarginRelease: door(futuresOrderMarginReleaseWire, (i) =>
    recipes.futuresOrderMarginRelease({ ...i, amount: parseAmount(i.amount) }),
  ),
  futuresOrderMarginApply: door(futuresOrderMarginApplyWire, ({ fee, ...i }) =>
    recipes.futuresOrderMarginApply({ ...i, amount: parseAmount(i.amount), ...(fee === undefined ? {} : { fee: parseAmount(fee) }) }),
  ),
  futuresFundingPay: door(futuresFundingPayWire, (i) => recipes.futuresFundingPay({ ...i, amount: parseAmount(i.amount) })),
  buybackOrderHold: door(buybackOrderHoldWire, (i) => recipes.buybackOrderHold({ ...i, amount: parseAmount(i.amount) })),
  buybackOrderHoldRelease: door(buybackOrderHoldReleaseWire, (i) =>
    recipes.buybackOrderHoldRelease({ ...i, amount: parseAmount(i.amount) }),
  ),
  tradeFill: door(tradeFillWire, (i) => recipes.tradeFill({ ...i, qty: parseAmount(i.qty), quoteAmount: parseAmount(i.quoteAmount) })),
  tradeFillMakerRebate: door(tradeFillMakerRebateWire, (i) =>
    recipes.tradeFillMakerRebate({ ...i, qty: parseAmount(i.qty), quoteAmount: parseAmount(i.quoteAmount) }),
  ),
  buybackTakerFill: door(buybackTakerFillWire, (i) =>
    recipes.buybackTakerFill({ ...i, qty: parseAmount(i.qty), quoteAmount: parseAmount(i.quoteAmount) }),
  ),
} as const satisfies Partial<Record<RecipeName, RecipeDoor>>;

export type PostRecipeName = keyof typeof RECIPE_DOORS;

export function isPostRecipeName(name: unknown): name is PostRecipeName {
  return typeof name === 'string' && Object.hasOwn(RECIPE_DOORS, name);
}

export const POST_RECIPE_NAMES: readonly PostRecipeName[] = Object.keys(RECIPE_DOORS).filter(isPostRecipeName);

/** The door's refusal when the body names no recipe it posts. Nothing is read or booked. */
export const POST_RECIPE_UNKNOWN = 'ledger.recipe_unknown';
/** The door's refusal when the inputs are not that recipe's, or the recipe refuses them. Nothing is read or booked. */
export const POST_RECIPE_INPUT_INVALID = 'ledger.recipe_input_invalid';

/** A session or API-key id as svc-trade stamps it (`auth-attribution.ts`): trimmed, never empty. */
const ATTRIBUTION_ID = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\s]+$/);
/**
 * Who placed what the post books: the signed principal's session id, its API key id, or both, never neither. The door
 * writes both into the post's meta (`sessionId`, `apiKeyId`, a missing one as null), after the recipe's own, exactly as
 * svc-trade stamped a post it built; it changes no leg, key, module or reason.
 */
const STAMP = z.union([
  z.object({ sessionId: ATTRIBUTION_ID, apiKeyId: ATTRIBUTION_ID.nullable() }).strict(),
  z.object({ sessionId: z.literal(null), apiKeyId: ATTRIBUTION_ID }).strict(),
]);
/**
 * On a fill, who placed each side: one stamp for the maker's order and one for the taker's. The door writes
 * `makerSessionId`, `makerApiKeyId`, `takerSessionId` and `takerApiKeyId` into the post's meta, after the recipe's own,
 * exactly as svc-trade stamped a fill it built.
 */
const FILL_STAMP = z.object({ maker: STAMP, taker: STAMP }).strict();
const ATTRIBUTION = z.union([STAMP, FILL_STAMP]);
export type PostRecipeAttribution = z.output<typeof STAMP>;
export type PostRecipeFillAttribution = z.output<typeof FILL_STAMP>;

/** The meta keys an attribution writes, in the order svc-trade wrote them. */
function attributionMeta(stamp: z.output<typeof ATTRIBUTION>): Record<string, string | null> {
  if ('maker' in stamp) {
    return {
      makerSessionId: stamp.maker.sessionId,
      makerApiKeyId: stamp.maker.apiKeyId,
      takerSessionId: stamp.taker.sessionId,
      takerApiKeyId: stamp.taker.apiKeyId,
    };
  }
  return { sessionId: stamp.sessionId, apiKeyId: stamp.apiKeyId };
}

const variant = <N extends PostRecipeName>(name: N) =>
  z.object({ recipe: z.literal(name), input: RECIPE_DOORS[name].wire, attribution: ATTRIBUTION.optional() }).strict();
const postRecipeInput = z.discriminatedUnion('recipe', [
  variant('academyPurchase'),
  variant('academyPurchaseRefund'),
  variant('feeCharge'),
  variant('chargeEarn'),
  variant('chargeCollect'),
  variant('bankTransfer'),
  variant('payReceivedHold'),
  variant('payReceivedRelease'),
  variant('payReceivedReturn'),
  variant('earnDeposit'),
  variant('earnWithdraw'),
  variant('earnPoolFund'),
  variant('earnInterest'),
  variant('loanCollateralLock'),
  variant('loanCollateralRelease'),
  variant('loanDraw'),
  variant('loanRepay'),
  variant('loanReserveFund'),
  variant('loanLiquidate'),
  variant('loanBadDebt'),
  variant('businessApprovalHold'),
  variant('businessApprovalRelease'),
  variant('businessApprovalSettle'),
  variant('businessPayroll'),
  variant('deposit'),
  variant('depositReverse'),
  variant('withdrawHold'),
  variant('withdrawSettle'),
  variant('withdrawReverse'),
  variant('chargebackOpen'),
  variant('chargebackShortfall'),
  variant('chargebackWon'),
  variant('chargebackShortfallRecovered'),
  variant('fxConversionHold'),
  variant('fxConversionRelease'),
  variant('fxConversion'),
  variant('fxConversionReverse'),
  variant('fxConversionLateFill'),
  variant('paymentCapture'),
  variant('merchantFeeEarn'),
  variant('partnerFeeEarn'),
  variant('paymentRefund'),
  variant('paymentRefundReverse'),
  variant('merchantSettlement'),
  variant('merchantProceedsPayoutHold'),
  variant('merchantProceedsPayoutSettle'),
  variant('merchantProceedsPayoutReverse'),
  variant('withdrawReturned'),
  variant('rewardPay'),
  variant('sweepFeesToRewards'),
  variant('staffHoldPlace'),
  variant('staffHoldRelease'),
  variant('staffHoldConfirm'),
  variant('stake'),
  variant('unstake'),
  variant('burn'),
  variant('mintEmission'),
  variant('campaignRewardLock'),
  variant('campaignRewardUnlock'),
  variant('campaignRewardForfeit'),
  variant('campaignBudgetFund'),
  variant('rewardOwe'),
  variant('rewardPayOut'),
  variant('rewardReclaim'),
  variant('escrowLock'),
  variant('escrowRelease'),
  variant('escrowRefund'),
  variant('marketPurchase'),
  variant('marketPurchaseHold'),
  variant('marketPurchaseRefund'),
  variant('marketPurchaseRelease'),
  variant('builderFeeEarn'),
  variant('builderFeeReceive'),
  variant('ownFundsMove'),
  variant('feeShareBudgetFund'),
  variant('feeShareOwe'),
  variant('orderHold'),
  variant('orderHoldRelease'),
  variant('marketMakerOrderHold'),
  variant('marketMakerOrderHoldRelease'),
  variant('marketMakerMakerFill'),
  variant('futuresInsuranceTopup'),
  variant('futuresRealizeProfit'),
  variant('futuresRealizeLoss'),
  variant('futuresMarginRelease'),
  variant('futuresMarginLock'),
  variant('futuresMarginAdd'),
  variant('futuresOrderMarginHold'),
  variant('futuresOrderMarginRelease'),
  variant('futuresOrderMarginApply'),
  variant('futuresFundingPay'),
  variant('buybackOrderHold'),
  variant('buybackOrderHoldRelease'),
  variant('tradeFill'),
  variant('tradeFillMakerRebate'),
  variant('buybackTakerFill'),
]);

const postedEntry = z.object({
  id: z.string(),
  txId: z.string(),
  accountId: z.string(),
  assetId: z.string(),
  direction: z.enum(['debit', 'credit']),
  /** Decimal string. */
  amount: z.string(),
  /** Decimal string; may be below zero on an account allowed to run negative (a treasury place). */
  balanceAfter: z.string(),
});

const SAMPLE_USER = '11111111-1111-4111-8111-111111111111';
const SAMPLE_TX = `0x${'ab'.repeat(32)}`;
const samplePurchase = {
  course: 'perps-101',
  userId: SAMPLE_USER,
  n: '1',
  assetId: 'USDC',
  amount: '2.5',
  to: { kind: 'treasury-wallet', walletId: '0x00000000000000000000000000000000000000aa' },
  paymentId: SAMPLE_TX,
};
const SAMPLE_BUSINESS = '22222222-2222-4222-8222-222222222222';
const sampleFee = {
  chargeId: `agent.usage:${SAMPLE_BUSINESS}:w1`,
  userId: SAMPLE_USER,
  module: 'agents',
  mode: 'asset',
  assetId: 'USDC',
  amount: '0.25',
  reason: 'agents.usage.metered',
};
/** svc-trade's spot fee paid in the token: 100 IFC gross at a 20% stake discount, 80 charged. */
const sampleTokenFee = {
  chargeId: 'ifc:BTC-USDT:7:taker',
  userId: SAMPLE_USER,
  module: 'trade',
  reason: 'trade.fill.fee_ifc',
  mode: 'token',
  tokenAssetId: 'IFC',
  grossTokenAmount: '100',
  discountBps: 2000,
};
const sampleEarn = {
  module: 'agents',
  saleId: `${SAMPLE_BUSINESS}.w1`,
  userId: SAMPLE_BUSINESS,
  memberUserId: SAMPLE_USER,
  assetId: 'USDC',
  price: { perUnit: '0.25' },
  units: '1',
};
const sampleCollect = {
  module: 'agents',
  userId: SAMPLE_USER,
  to: { kind: 'partner-reserve', partnerId: 'reserve-a' },
  paymentId: 'pay_123',
  assetId: 'USDC',
  amount: '0.25',
};

const SAMPLE_PAYEE = '33333333-3333-4333-8333-333333333333';
const sampleTransfer = {
  transferId: SAMPLE_BUSINESS,
  occurrence: 0,
  from: { ownerType: 'user', ownerId: SAMPLE_USER, assetId: 'USDC', kind: 'available' },
  to: { ownerType: 'user', ownerId: SAMPLE_PAYEE, assetId: 'USDC', kind: 'available' },
  amount: '12.5',
  kind: 'manual',
  keySpace: 'p2p',
};
const sampleHold = { holdId: SAMPLE_BUSINESS, userId: SAMPLE_PAYEE, assetId: 'USDC', amount: '12.5' };
const SAMPLE_POOL = '44444444-4444-4444-8444-444444444444';
const samplePosition = { positionId: SAMPLE_BUSINESS, poolId: SAMPLE_POOL, userId: SAMPLE_USER, assetId: 'USDT', amount: '100' };
const sampleFund = { poolId: SAMPLE_POOL, fundingId: 'treasury-2026-11', assetId: 'USDT', amount: '50' };
const sampleInterest = {
  poolId: SAMPLE_POOL,
  date: '2026-11-22',
  assetId: 'USDT',
  payouts: [
    { userId: SAMPLE_USER, amount: '0.013698630136986301' },
    { userId: SAMPLE_PAYEE, amount: '0.5' },
  ],
};
const SAMPLE_LOAN = '55555555-5555-4555-8555-555555555555';
const sampleCollateral = { loanId: SAMPLE_LOAN, userId: SAMPLE_USER, collateralAssetId: 'BTC', amount: '0.5', sequence: 0 };
const sampleDraw = { loanId: SAMPLE_LOAN, userId: SAMPLE_USER, debtAssetId: 'USDT', principal: '1000' };
const sampleRepay = { ...sampleDraw, principal: '100', interest: '1.25', sequence: 1 };
const marketMaker = (assetId: string) => ({ ownerType: 'house', ownerId: 'market-maker', assetId, kind: 'available' });
const sampleLiquidate = {
  loanId: SAMPLE_LOAN,
  userId: SAMPLE_USER,
  tranche: 0,
  collateralAssetId: 'BTC',
  collateralSold: '0.1',
  debtAssetId: 'USDT',
  proceeds: '6000',
  principalRepaid: '5000',
  interestRepaid: '10',
  penalty: '300',
  surplusToBorrower: '690',
  buyer: { collateralTo: marketMaker('BTC'), proceedsFrom: marketMaker('USDT') },
  markPrice: '60000',
};
const SAMPLE_SPACE = '66666666-6666-4666-8666-666666666666';
const sampleStaffHold = { holdNo: '7', userId: SAMPLE_USER, assetId: 'USDC', amount: '25' };
const sampleStaffRelease = { ...sampleStaffHold, releaseNo: '1', cause: { kind: 'approval', approvalId: SAMPLE_BUSINESS } };
const sampleStaffConfirm = {
  ...sampleStaffHold,
  heldRemaining: '25',
  attempt: '1',
  approvalId: SAMPLE_BUSINESS,
  confirmAccount: 'ops-review',
};
const sampleStake = { stakeId: SAMPLE_LOAN, userId: SAMPLE_USER, assetId: 'IFC', amount: '1000', tier: 'flex' };
const sampleSpace = { ownerType: 'subaccount', ownerId: SAMPLE_SPACE, assetId: 'USDC', kind: 'available' };
const samplePrimary = { ownerType: 'user', ownerId: SAMPLE_USER, assetId: 'USDC', kind: 'available' };
const sampleApproval = { approvalId: SAMPLE_BUSINESS, from: samplePrimary, amount: '250' };
const samplePayroll = {
  payrollId: SAMPLE_BUSINESS.toUpperCase(),
  from: samplePrimary,
  recipients: [
    { to: sampleSpace, amount: '100' },
    { to: { ...samplePrimary, ownerId: SAMPLE_PAYEE }, amount: '50' },
  ],
};
const sampleDeposit = { userId: SAMPLE_USER, assetId: 'USDC', amount: '25', rail: 'bank-crypto-ledger', railRef: 'tx 0xabc' };
/** svc-pay's chargeback: 30 from the unsettled window, 5 from settled proceeds. */
const sampleChargeback = {
  disputeId: 'dsp-1',
  paymentId: 'pay-1',
  merchantId: SAMPLE_BUSINESS,
  merchantUserId: SAMPLE_USER,
  assetId: 'USDT',
  rail: 'card-sandbox',
  fromClearing: '30',
  fromMerchantBalance: '5',
};
const sampleChargebackShortfall = {
  disputeId: 'dsp-1',
  paymentId: 'pay-1',
  merchantId: SAMPLE_BUSINESS,
  assetId: 'USDT',
  rail: 'card-sandbox',
  amount: '10',
};
const sampleFxHold = {
  conversionId: SAMPLE_LOAN,
  merchantId: SAMPLE_BUSINESS,
  fromAsset: 'USD',
  amount: '100',
};
const sampleFxFill = {
  conversionId: SAMPLE_LOAN,
  merchantId: SAMPLE_BUSINESS,
  merchantUserId: SAMPLE_USER,
  venueId: 'binance-spot',
  fromAsset: 'USD',
  toAsset: 'USDT',
  fromAmount: '100',
  toAmount: '99.5',
  feeAmount: '0.3',
  spreadAmount: '0.2',
};
const samplePaymentCapture = {
  paymentId: SAMPLE_LOAN,
  merchantId: SAMPLE_BUSINESS,
  assetId: 'USDT',
  amount: '100',
  rail: 'card-sandbox',
  railRef: 'cap_1',
};
const sampleMerchantFeeEarn = {
  module: 'pay',
  merchantId: SAMPLE_BUSINESS,
  paymentId: SAMPLE_LOAN,
  assetId: 'USDC',
  grossAmount: '100',
  rate: { bps: 100 },
};
const samplePartnerFeeEarn = {
  partnerId: 'card-sandbox',
  module: 'pay',
  paymentId: SAMPLE_LOAN,
  assetId: 'USDC',
  grossAmount: '100',
  rate: { bps: 100 },
};
const samplePaymentRefund = {
  refundId: `${SAMPLE_LOAN}:1`,
  paymentId: SAMPLE_LOAN,
  merchantId: SAMPLE_BUSINESS,
  merchantUserId: SAMPLE_USER,
  assetId: 'USDT',
  amount: '25',
  rail: 'card-sandbox',
  source: 'clearing' as const,
};
const sampleMerchantSettlement = {
  merchantId: SAMPLE_BUSINESS,
  window: '2026-12-02',
  assetId: 'USDT',
  gross: '100',
  fee: '2.5',
};
const sampleMerchantProceedsPayout = {
  merchantId: SAMPLE_BUSINESS,
  assetId: 'USDT',
  amount: '97.5',
  rail: 'crypto-native',
  withdrawalId: `${SAMPLE_LOAN}:0`,
};
const sampleWithdraw = {
  userId: SAMPLE_USER,
  assetId: 'USDC',
  amount: '25',
  rail: 'card-sim',
  withdrawalId: `cash-out:${SAMPLE_BUSINESS}`,
};
const sampleReward = {
  rewardId: `bank.card.cashback:${SAMPLE_BUSINESS}`,
  userId: SAMPLE_USER,
  assetId: 'USDC',
  amount: '0.25',
  reason: 'bank.card.cashback',
};
const sampleSweep = { windowId: 'bank.card:2026-11', sourceModule: 'bank', assetId: 'USDC', amount: '10' };
const SAMPLE_CAMPAIGN = '77777777-7777-4777-8777-777777777777';
const sampleRewardKey = `task:${SAMPLE_CAMPAIGN}:${SAMPLE_USER}:once`;
const sampleCampaignLock = { rewardKey: sampleRewardKey, userId: SAMPLE_USER, assetId: 'USDC', amount: '5' };
const sampleRewardId = `campaign:${SAMPLE_CAMPAIGN}:task-${SAMPLE_CAMPAIGN}-${SAMPLE_USER}-once`;
const sampleOwe = {
  campaignId: SAMPLE_CAMPAIGN,
  rewardId: sampleRewardId,
  userId: SAMPLE_USER,
  kind: 'reward',
  assetId: 'USDC',
  amount: '5',
  ceiling: { perCampaign: '1000', total: '10000' },
  owedSoFar: { campaign: '0', total: '0' },
};
const sampleEscrow = { tradeId: SAMPLE_LOAN, sellerId: SAMPLE_USER, buyerId: SAMPLE_PAYEE, assetId: 'USDT', amount: '100' };
const sampleMarket = { purchaseId: SAMPLE_LOAN, listingId: SAMPLE_CAMPAIGN, buyerId: SAMPLE_USER, assetId: 'USDC' };
const sampleMarketSale = { ...sampleMarket, vendorUserId: SAMPLE_PAYEE, price: '25', commissionBps: 500 };
const sampleBuilderEarn = {
  venueId: 'test-venue-sim',
  venueAccount: `0x${'aa'.repeat(20)}`,
  fillId: '9001',
  assetId: 'USDC',
  amount: '0.25',
  userId: SAMPLE_USER,
};
const sampleBuilderClaim = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', amount: '0.25' };
const sampleFeeShareFund = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', claimAmount: '0.25', amount: '0.1' };
const sampleFeeShareOwe = {
  venueId: 'test-venue-sim',
  venueAccount: `0x${'aa'.repeat(20)}`,
  fillId: '9001',
  recipient: { kind: 'lead-trader', userId: SAMPLE_USER },
  assetId: 'USDC',
  feeEarned: '0.25',
  rate: { bps: 2000 },
  amount: '0.05',
  sharedSoFarOnFill: '0',
};
const sampleOwnFundsMove = {
  from: { kind: 'venue-builder-account', venueId: 'test-venue-sim' },
  to: { kind: 'treasury-wallet', walletId: 'base:ops' },
  assetId: 'USDC',
  amount: '9.5',
  reference: SAMPLE_TX,
  costs: [{ kind: 'venue-withdrawal-fee', paidTo: 'test-venue-sim', amount: '0.5' }],
};
const SAMPLE_ORDER = '0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
const SAMPLE_MM_ORDER = '1a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
const sampleOrderHold = { orderId: SAMPLE_ORDER, userId: SAMPLE_USER, assetId: 'USDT', amount: '100' };
const sampleMmHold = { orderId: SAMPLE_MM_ORDER, assetId: 'BTC', amount: '0.001' };
const sampleFuturesProfit = {
  profitId: 'close-7f3c:profit',
  positionId: '3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
  userId: SAMPLE_USER,
  assetId: 'USDT',
  amount: '42.5',
};
const sampleMmFill = {
  fillId: '2a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
  takerId: SAMPLE_USER,
  makerOrderId: SAMPLE_MM_ORDER,
  takerOrderId: SAMPLE_ORDER,
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  qty: '0.001',
  quoteAmount: '100',
  takerSide: 'buy',
  makerFeeBps: 0,
  takerFeeBps: 0,
};
const sampleTradeFill = { ...sampleMmFill, makerId: '33333333-3333-4333-8333-333333333333' };
const sampleMarketRelease = {
  ...sampleMarket,
  amount: '25',
  heldAmount: '25',
  refundedAmount: '0',
  vendorUserId: SAMPLE_PAYEE,
  commissionBps: 500,
};

export const LEDGER_POST_RECIPE = defineProcedure({
  name: 'ledger.postRecipe',
  service: 'svc-ledger',
  transport: 'http',
  method: 'POST',
  path: '/trpc/postRecipe',
  /** The services granted a recipe on this door (`gate/caller-allowlist.ts`); each holds a grant for one of its recipes (`post-recipe-client.test.ts`). */
  access: {
    caller: 'service',
    callers: [
      'svc-academy',
      'svc-agents',
      'svc-bank',
      'svc-campaigns',
      'svc-identity',
      'svc-market',
      'svc-ops',
      'svc-p2p',
      'svc-pay',
      'svc-token',
      'svc-trade',
    ],
  },
  /** Plain-HTTP refusals: status and `{ message, code }` from svc-ledger's `httpError`. */
  refusals: {
    [POST_RECIPE_UNKNOWN]: 'BAD_REQUEST',
    [POST_RECIPE_INPUT_INVALID]: 'BAD_REQUEST',
    'ledger.recipe_required': 'BAD_REQUEST',
    'ledger.insufficient_funds': 'BAD_REQUEST',
    'ledger.owner_identity_space': 'BAD_REQUEST',
    [REWARD_CEILING_UNSET_CODE]: 'BAD_REQUEST',
    [REWARD_CEILING_EXCEEDED_CODE]: 'BAD_REQUEST',
    [FEE_SHARE_OVER_CLAIM_CODE]: 'BAD_REQUEST',
    [FEE_SHARE_RATE_UNSET_CODE]: 'BAD_REQUEST',
    [FEE_SHARE_EXCEEDED_CODE]: 'BAD_REQUEST',
    [MERCHANT_FEE_UNSET_CODE]: 'BAD_REQUEST',
    [PARTNER_FEE_RATE_UNSET_CODE]: 'BAD_REQUEST',
    'ledger.withdraw_return_unbound': 'BAD_REQUEST',
    'ledger.unauthenticated': 'UNAUTHORIZED',
    'ledger.caller_unbound': 'UNAUTHORIZED',
    'ledger.caller_forbidden': 'FORBIDDEN',
    'ledger.idempotency_conflict': 'CONFLICT',
    'ledger.frozen': 'PRECONDITION_FAILED',
    'ledger.custody_layer_off': 'PRECONDITION_FAILED',
    'ledger.writes_blocked_store_unavailable': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_store_disk_full': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_clock_skew': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_post_expired': 'SERVICE_UNAVAILABLE',
  },
  input: postRecipeInput,
  samples: [
    { verdict: 'accept', input: { recipe: 'academyPurchase', input: samplePurchase } },
    {
      verdict: 'accept',
      input: {
        recipe: 'academyPurchaseRefund',
        input: {
          course: 'perps-101',
          userId: SAMPLE_USER,
          n: '12',
          assetId: 'USDC',
          amount: '0.000000000000000001',
          from: { kind: 'partner-reserve', partnerId: 'reserve-a' },
          paymentId: SAMPLE_TX,
        },
      },
    },
    { verdict: 'accept', input: { recipe: 'feeCharge', input: sampleFee } },
    { verdict: 'accept', input: { recipe: 'feeCharge', input: sampleTokenFee } },
    { verdict: 'accept', input: { recipe: 'chargeEarn', input: sampleEarn } },
    { verdict: 'accept', input: { recipe: 'chargeCollect', input: sampleCollect } },
    { verdict: 'accept', input: { recipe: 'bankTransfer', input: sampleTransfer } },
    {
      verdict: 'accept',
      input: { recipe: 'bankTransfer', input: { ...sampleTransfer, occurrence: 3, kind: 'scheduled', keySpace: 'sched' } },
    },
    { verdict: 'accept', input: { recipe: 'payReceivedHold', input: sampleHold } },
    { verdict: 'accept', input: { recipe: 'payReceivedRelease', input: { ...sampleHold, heldAmount: '12.5' } } },
    {
      verdict: 'accept',
      input: { recipe: 'payReceivedReturn', input: { ...sampleHold, heldAmount: '12.5', payerUserId: SAMPLE_USER } },
    },
    { verdict: 'accept', input: { recipe: 'earnDeposit', input: samplePosition } },
    { verdict: 'accept', input: { recipe: 'earnWithdraw', input: samplePosition } },
    { verdict: 'accept', input: { recipe: 'earnPoolFund', input: sampleFund } },
    { verdict: 'accept', input: { recipe: 'earnInterest', input: sampleInterest } },
    { verdict: 'accept', input: { recipe: 'loanCollateralLock', input: sampleCollateral } },
    { verdict: 'accept', input: { recipe: 'loanCollateralRelease', input: { ...sampleCollateral, sequence: 2 } } },
    { verdict: 'accept', input: { recipe: 'loanDraw', input: sampleDraw } },
    { verdict: 'accept', input: { recipe: 'loanRepay', input: sampleRepay } },
    {
      verdict: 'accept',
      input: { recipe: 'loanReserveFund', input: { fundingId: 'treasury-2026-11', debtAssetId: 'USDT', amount: '50000' } },
    },
    { verdict: 'accept', input: { recipe: 'loanLiquidate', input: sampleLiquidate } },
    { verdict: 'accept', input: { recipe: 'loanBadDebt', input: { loanId: SAMPLE_LOAN, debtAssetId: 'USDT', shortfall: '12.5' } } },
    { verdict: 'accept', input: { recipe: 'businessApprovalHold', input: sampleApproval } },
    { verdict: 'accept', input: { recipe: 'businessApprovalRelease', input: { ...sampleApproval, from: sampleSpace } } },
    { verdict: 'accept', input: { recipe: 'businessApprovalSettle', input: { ...sampleApproval, to: sampleSpace } } },
    { verdict: 'accept', input: { recipe: 'businessPayroll', input: samplePayroll } },
    { verdict: 'accept', input: { recipe: 'deposit', input: sampleDeposit } },
    { verdict: 'accept', input: { recipe: 'withdrawHold', input: sampleWithdraw } },
    { verdict: 'accept', input: { recipe: 'withdrawSettle', input: sampleWithdraw } },
    { verdict: 'accept', input: { recipe: 'withdrawReverse', input: sampleWithdraw } },
    { verdict: 'accept', input: { recipe: 'withdrawHold', input: { ...sampleWithdraw, fee: '0.5' } } },
    { verdict: 'accept', input: { recipe: 'depositReverse', input: { ...sampleDeposit, depositId: 'bank-crypto-ledger:0xabc' } } },
    { verdict: 'accept', input: { recipe: 'chargebackOpen', input: sampleChargeback } },
    { verdict: 'accept', input: { recipe: 'chargebackOpen', input: { ...sampleChargeback, settledPot: 'user' } } },
    { verdict: 'accept', input: { recipe: 'chargebackShortfall', input: sampleChargebackShortfall } },
    { verdict: 'accept', input: { recipe: 'chargebackWon', input: sampleChargeback } },
    { verdict: 'accept', input: { recipe: 'chargebackShortfallRecovered', input: sampleChargebackShortfall } },
    { verdict: 'accept', input: { recipe: 'fxConversionHold', input: sampleFxHold } },
    { verdict: 'accept', input: { recipe: 'fxConversionRelease', input: sampleFxHold } },
    { verdict: 'accept', input: { recipe: 'fxConversionRelease', input: { ...sampleFxHold, sequence: 1 } } },
    { verdict: 'accept', input: { recipe: 'fxConversion', input: sampleFxFill } },
    { verdict: 'accept', input: { recipe: 'fxConversionReverse', input: sampleFxFill } },
    { verdict: 'accept', input: { recipe: 'fxConversionLateFill', input: { ...sampleFxFill, auditId: 'audit-1', funding: 'merchant' } } },
    { verdict: 'accept', input: { recipe: 'fxConversionLateFill', input: { ...sampleFxFill, auditId: 'audit-1', funding: 'inventory' } } },
    { verdict: 'accept', input: { recipe: 'paymentCapture', input: samplePaymentCapture } },
    { verdict: 'accept', input: { recipe: 'merchantFeeEarn', input: sampleMerchantFeeEarn } },
    { verdict: 'accept', input: { recipe: 'merchantFeeEarn', input: { ...sampleMerchantFeeEarn, rate: { bps: null } } } },
    { verdict: 'accept', input: { recipe: 'partnerFeeEarn', input: samplePartnerFeeEarn } },
    { verdict: 'accept', input: { recipe: 'partnerFeeEarn', input: { ...samplePartnerFeeEarn, rate: { bps: null } } } },
    { verdict: 'accept', input: { recipe: 'paymentRefund', input: samplePaymentRefund } },
    { verdict: 'accept', input: { recipe: 'paymentRefund', input: { ...samplePaymentRefund, source: 'settled', settledPot: 'user' } } },
    { verdict: 'accept', input: { recipe: 'paymentRefundReverse', input: samplePaymentRefund } },
    { verdict: 'accept', input: { recipe: 'merchantSettlement', input: sampleMerchantSettlement } },
    { verdict: 'accept', input: { recipe: 'merchantSettlement', input: { ...sampleMerchantSettlement, fee: '0' } } },
    { verdict: 'accept', input: { recipe: 'merchantProceedsPayoutHold', input: sampleMerchantProceedsPayout } },
    { verdict: 'accept', input: { recipe: 'merchantProceedsPayoutSettle', input: sampleMerchantProceedsPayout } },
    { verdict: 'accept', input: { recipe: 'merchantProceedsPayoutReverse', input: sampleMerchantProceedsPayout } },
    { verdict: 'accept', input: { recipe: 'withdrawReturned', input: sampleWithdraw } },
    { verdict: 'accept', input: { recipe: 'rewardPay', input: sampleReward } },
    { verdict: 'accept', input: { recipe: 'sweepFeesToRewards', input: sampleSweep } },
    {
      verdict: 'accept',
      input: {
        recipe: 'sweepFeesToRewards',
        input: { ...sampleSweep, windowId: `affiliate:fill-1:${SAMPLE_PAYEE}:h1`, sourceModule: 'trade' },
      },
    },
    { verdict: 'accept', input: { recipe: 'staffHoldPlace', input: sampleStaffHold } },
    { verdict: 'accept', input: { recipe: 'staffHoldRelease', input: sampleStaffRelease } },
    {
      verdict: 'accept',
      input: {
        recipe: 'staffHoldRelease',
        input: { ...sampleStaffRelease, cause: { kind: 'expiry', expiresAt: '2026-11-30T15:00:00.000Z' } },
      },
    },
    { verdict: 'accept', input: { recipe: 'staffHoldConfirm', input: sampleStaffConfirm } },
    { verdict: 'accept', input: { recipe: 'stake', input: sampleStake } },
    { verdict: 'accept', input: { recipe: 'unstake', input: { ...sampleStake, tier: 'm12' } } },
    { verdict: 'accept', input: { recipe: 'burn', input: { runId: SAMPLE_BUSINESS, assetId: 'IFC', amount: '12.5' } } },
    { verdict: 'accept', input: { recipe: 'mintEmission', input: { epoch: 0, assetId: 'IFC', amount: '136000' } } },
    { verdict: 'accept', input: { recipe: 'campaignRewardLock', input: sampleCampaignLock } },
    { verdict: 'accept', input: { recipe: 'campaignRewardUnlock', input: sampleCampaignLock } },
    { verdict: 'accept', input: { recipe: 'campaignRewardForfeit', input: sampleCampaignLock } },
    {
      verdict: 'accept',
      input: {
        recipe: 'campaignBudgetFund',
        input: { campaignId: SAMPLE_CAMPAIGN, decisionId: `claim-task-${SAMPLE_USER}`, assetId: 'USDC', amount: '5' },
      },
    },
    { verdict: 'accept', input: { recipe: 'rewardOwe', input: sampleOwe } },
    { verdict: 'accept', input: { recipe: 'rewardOwe', input: { ...sampleOwe, ceiling: { perCampaign: null, total: null } } } },
    {
      verdict: 'accept',
      input: {
        recipe: 'rewardPayOut',
        input: {
          rewardId: sampleRewardId,
          from: { kind: 'treasury-wallet', walletId: 'base:ops' },
          toWallet: `0x${'Ab'.repeat(20)}`,
          chainTx: SAMPLE_TX,
          assetId: 'USDC',
          amount: '5',
        },
      },
    },
    {
      verdict: 'accept',
      input: {
        recipe: 'rewardReclaim',
        input: { campaignId: SAMPLE_CAMPAIGN, rewardId: sampleRewardId, caseId: `risk-${SAMPLE_USER}`, assetId: 'USDC', amount: '5' },
      },
    },
    { verdict: 'accept', input: { recipe: 'escrowLock', input: sampleEscrow } },
    { verdict: 'accept', input: { recipe: 'escrowRelease', input: { ...sampleEscrow, feeBps: 30 } } },
    { verdict: 'accept', input: { recipe: 'escrowRefund', input: { ...sampleEscrow, resolution: 'seller.cancelled' } } },
    { verdict: 'accept', input: { recipe: 'marketPurchase', input: sampleMarketSale } },
    { verdict: 'accept', input: { recipe: 'marketPurchaseHold', input: { ...sampleMarket, amount: '25' } } },
    { verdict: 'accept', input: { recipe: 'marketPurchaseRefund', input: { ...sampleMarket, amount: '25', refundNo: 1 } } },
    { verdict: 'accept', input: { recipe: 'marketPurchaseRelease', input: sampleMarketRelease } },
    { verdict: 'accept', input: { recipe: 'builderFeeEarn', input: sampleBuilderEarn } },
    { verdict: 'accept', input: { recipe: 'builderFeeReceive', input: sampleBuilderClaim } },
    { verdict: 'accept', input: { recipe: 'ownFundsMove', input: sampleOwnFundsMove } },
    { verdict: 'accept', input: { recipe: 'feeShareBudgetFund', input: sampleFeeShareFund } },
    { verdict: 'accept', input: { recipe: 'feeShareOwe', input: sampleFeeShareOwe } },
    { verdict: 'accept', input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, rate: { bps: null } } } },
    { verdict: 'refuse', input: { recipe: 'feeShareBudgetFund', input: { ...sampleFeeShareFund, claimId: 'claim:1' } } },
    { verdict: 'refuse', input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, rate: { bps: 10_001 } } } },
    {
      verdict: 'refuse',
      input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, recipient: { kind: 'follower', userId: SAMPLE_USER } } },
    },
    { verdict: 'accept', input: { recipe: 'orderHold', input: sampleOrderHold } },
    { verdict: 'accept', input: { recipe: 'orderHoldRelease', input: { ...sampleOrderHold, sequence: 0 } } },
    {
      verdict: 'accept',
      input: { recipe: 'orderHold', input: sampleOrderHold, attribution: { sessionId: SAMPLE_USER, apiKeyId: null } },
    },
    {
      verdict: 'accept',
      input: {
        recipe: 'buybackOrderHold',
        input: { orderId: SAMPLE_ORDER, quoteAsset: 'USDT', amount: '100' },
        attribution: { sessionId: null, apiKeyId: 'house-buyback' },
      },
    },
    {
      verdict: 'accept',
      input: { recipe: 'buybackOrderHoldRelease', input: { orderId: SAMPLE_ORDER, quoteAsset: 'USDT', amount: '1', sequence: 0 } },
    },
    {
      verdict: 'accept',
      input: {
        recipe: 'tradeFill',
        input: sampleTradeFill,
        attribution: { maker: { sessionId: SAMPLE_USER, apiKeyId: null }, taker: { sessionId: null, apiKeyId: 'k1' } },
      },
    },
    { verdict: 'accept', input: { recipe: 'tradeFillMakerRebate', input: { ...sampleTradeFill, takerFeeBps: 10, makerRebateBps: 2 } } },
    {
      verdict: 'accept',
      input: {
        recipe: 'buybackTakerFill',
        input: {
          fillId: sampleMmFill.fillId,
          makerId: SAMPLE_USER,
          makerOrderId: SAMPLE_MM_ORDER,
          takerOrderId: SAMPLE_ORDER,
          baseAsset: 'IFC',
          quoteAsset: 'USDT',
          qty: '5',
          quoteAmount: '100',
          makerFeeBps: 10,
        },
      },
    },
    {
      verdict: 'refuse',
      input: { recipe: 'tradeFill', input: sampleTradeFill, attribution: { maker: { sessionId: SAMPLE_USER, apiKeyId: null } } },
    },
    {
      verdict: 'refuse',
      input: { recipe: 'tradeFillMakerRebate', input: { ...sampleTradeFill, takerFeeBps: 10, makerRebateBps: 10_000 } },
    },
    { verdict: 'accept', input: { recipe: 'marketMakerOrderHold', input: sampleMmHold } },
    { verdict: 'accept', input: { recipe: 'marketMakerOrderHoldRelease', input: { ...sampleMmHold, sequence: 0 } } },
    { verdict: 'accept', input: { recipe: 'marketMakerMakerFill', input: sampleMmFill } },
    { verdict: 'accept', input: { recipe: 'marketMakerMakerFill', input: { ...sampleMmFill, takerSide: 'sell', product: 'convert' } } },
    { verdict: 'refuse', input: { recipe: 'orderHold', input: { ...sampleOrderHold, orderId: 'order-1' } } },
    { verdict: 'refuse', input: { recipe: 'orderHoldRelease', input: sampleOrderHold } },
    {
      verdict: 'refuse',
      input: { recipe: 'orderHold', input: sampleOrderHold, attribution: { sessionId: null, apiKeyId: null } },
    },
    {
      verdict: 'refuse',
      input: { recipe: 'buybackOrderHold', input: { orderId: 'buyback-1', quoteAsset: 'USDT', amount: '100' } },
    },
    { verdict: 'refuse', input: { recipe: 'marketMakerOrderHoldRelease', input: sampleMmHold } },
    { verdict: 'refuse', input: { recipe: 'marketMakerMakerFill', input: { ...sampleMmFill, takerFeeBps: 10_000 } } },
    { verdict: 'refuse', input: { recipe: 'marketMakerMakerFill', input: { ...sampleMmFill, product: 'otc' } } },
    { verdict: 'accept', input: { recipe: 'futuresInsuranceTopup', input: { topupId: 'topup-1', assetId: 'USDT', amount: '250' } } },
    { verdict: 'refuse', input: { recipe: 'futuresInsuranceTopup', input: { topupId: 'top up 1', assetId: 'USDT', amount: '250' } } },
    { verdict: 'accept', input: { recipe: 'futuresRealizeProfit', input: sampleFuturesProfit } },
    { verdict: 'refuse', input: { recipe: 'futuresRealizeProfit', input: { ...sampleFuturesProfit, userId: 'u1' } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, fillId: 'fill:1' } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, venueId: 'Test-Venue' } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeReceive', input: { ...sampleBuilderClaim, amount: 0.25 } } },
    { verdict: 'refuse', input: { recipe: 'ownFundsMove', input: { ...sampleOwnFundsMove, reference: 'two words' } } },
    {
      verdict: 'refuse',
      input: { recipe: 'ownFundsMove', input: { ...sampleOwnFundsMove, costs: [{ kind: 'gas', paidTo: 'base', amount: '0.1' }] } },
    },
    { verdict: 'refuse', input: { recipe: 'marketPurchase', input: { ...sampleMarketSale, commissionBps: undefined } } },
    { verdict: 'refuse', input: { recipe: 'marketPurchase', input: { ...sampleMarketSale, price: 25 } } },
    { verdict: 'refuse', input: { recipe: 'marketPurchaseHold', input: { ...sampleMarket, purchaseId: 'p-1', amount: '25' } } },
    { verdict: 'refuse', input: { recipe: 'marketPurchaseRefund', input: { ...sampleMarket, amount: '25', refundNo: 0 } } },
    { verdict: 'refuse', input: { recipe: 'marketPurchaseRelease', input: { ...sampleMarketRelease, refundedAmount: undefined } } },
    { verdict: 'refuse', input: { recipe: 'escrowLock', input: { ...sampleEscrow, tradeId: 'trade-1' } } },
    { verdict: 'refuse', input: { recipe: 'escrowRelease', input: sampleEscrow } },
    { verdict: 'refuse', input: { recipe: 'escrowRelease', input: { ...sampleEscrow, feeBps: 10_000 } } },
    { verdict: 'refuse', input: { recipe: 'escrowRefund', input: { ...sampleEscrow, resolution: 'seller.cancelled', ruling: {} } } },
    { verdict: 'refuse', input: { recipe: 'stake', input: { ...sampleStake, tier: 'm6' } } },
    { verdict: 'refuse', input: { recipe: 'unstake', input: { ...sampleStake, stakeId: 'stake 1' } } },
    { verdict: 'refuse', input: { recipe: 'burn', input: { runId: 'r1', assetId: 'IFC', amount: '1', from: samplePrimary } } },
    { verdict: 'refuse', input: { recipe: 'mintEmission', input: { epoch: '0', assetId: 'IFC', amount: '1' } } },
    { verdict: 'refuse', input: { recipe: 'staffHoldPlace', input: { ...sampleStaffHold, holdNo: '0' } } },
    { verdict: 'refuse', input: { recipe: 'staffHoldPlace', input: { ...sampleStaffHold, holdNo: 7 } } },
    { verdict: 'refuse', input: { recipe: 'staffHoldRelease', input: { ...sampleStaffRelease, cause: { kind: 'founder' } } } },
    { verdict: 'refuse', input: { recipe: 'staffHoldConfirm', input: { ...sampleStaffConfirm, heldRemaining: undefined } } },
    { verdict: 'refuse', input: { recipe: 'loanCollateralLock', input: { ...sampleCollateral, sequence: '0' } } },
    { verdict: 'refuse', input: { recipe: 'loanCollateralLock', input: { ...sampleCollateral, sequence: -1 } } },
    { verdict: 'refuse', input: { recipe: 'loanDraw', input: { ...sampleDraw, principal: 1000 } } },
    { verdict: 'refuse', input: { recipe: 'loanRepay', input: { ...sampleRepay, interest: undefined } } },
    {
      verdict: 'refuse',
      input: { recipe: 'loanReserveFund', input: { fundingId: 'f', debtAssetId: 'USDT', amount: '1', from: samplePrimary } },
    },
    {
      verdict: 'refuse',
      input: { recipe: 'loanLiquidate', input: { ...sampleLiquidate, buyer: { ...sampleLiquidate.buyer, collateralTo: samplePrimary } } },
    },
    {
      verdict: 'refuse',
      input: { recipe: 'businessApprovalHold', input: { ...sampleApproval, from: { ...samplePrimary, ownerType: 'house' } } },
    },
    { verdict: 'refuse', input: { recipe: 'businessPayroll', input: { ...samplePayroll, payrollId: 'run-1' } } },
    { verdict: 'refuse', input: { recipe: 'deposit', input: { ...sampleDeposit, subAccountId: SAMPLE_SPACE } } },
    { verdict: 'refuse', input: { recipe: 'withdrawHold', input: { ...sampleWithdraw, fee: '-1' } } },
    { verdict: 'refuse', input: { recipe: 'depositReverse', input: { ...sampleDeposit, depositId: 'tx 0xabc' } } },
    { verdict: 'refuse', input: { recipe: 'chargebackOpen', input: { ...sampleChargeback, settledPot: 'house' } } },
    { verdict: 'refuse', input: { recipe: 'chargebackShortfall', input: { ...sampleChargebackShortfall, merchantId: 'a b' } } },
    { verdict: 'refuse', input: { recipe: 'fxConversionRelease', input: { ...sampleFxHold, sequence: -1 } } },
    { verdict: 'refuse', input: { recipe: 'fxConversionLateFill', input: { ...sampleFxFill, auditId: 'audit 1', funding: 'merchant' } } },
    { verdict: 'refuse', input: { recipe: 'fxConversionLateFill', input: { ...sampleFxFill, auditId: 'audit-1', funding: 'house' } } },
    { verdict: 'refuse', input: { recipe: 'paymentCapture', input: { ...samplePaymentCapture, railRef: '' } } },
    { verdict: 'refuse', input: { recipe: 'merchantFeeEarn', input: { ...sampleMerchantFeeEarn, paymentId: 'a:b' } } },
    { verdict: 'refuse', input: { recipe: 'merchantFeeEarn', input: { ...sampleMerchantFeeEarn, rate: { bps: 10_001 } } } },
    { verdict: 'refuse', input: { recipe: 'partnerFeeEarn', input: { ...samplePartnerFeeEarn, partnerId: 'Card-Sandbox' } } },
    { verdict: 'refuse', input: { recipe: 'paymentRefund', input: { ...samplePaymentRefund, source: 'house' } } },
    { verdict: 'refuse', input: { recipe: 'paymentRefundReverse', input: { ...samplePaymentRefund, settledPot: 'house' } } },
    { verdict: 'refuse', input: { recipe: 'merchantSettlement', input: { ...sampleMerchantSettlement, window: '2026 12 02' } } },
    { verdict: 'refuse', input: { recipe: 'merchantSettlement', input: { ...sampleMerchantSettlement, merchantUserId: SAMPLE_USER } } },
    { verdict: 'refuse', input: { recipe: 'merchantProceedsPayoutHold', input: { ...sampleMerchantProceedsPayout, withdrawalId: 'a b' } } },
    { verdict: 'refuse', input: { recipe: 'merchantProceedsPayoutSettle', input: { ...sampleMerchantProceedsPayout, rail: 'a b' } } },
    { verdict: 'refuse', input: { recipe: 'withdrawReturned', input: { ...sampleWithdraw, fee: '1' } } },
    { verdict: 'refuse', input: { recipe: 'withdrawSettle', input: { ...sampleWithdraw, rail: 'card sim' } } },
    { verdict: 'refuse', input: { recipe: 'rewardPay', input: { ...sampleReward, reason: 'Cash Back' } } },
    { verdict: 'refuse', input: { recipe: 'sweepFeesToRewards', input: { ...sampleSweep, sourceModule: 'Trade' } } },
    { verdict: 'refuse', input: { recipe: 'sweepFeesToRewards', input: { ...sampleSweep, sourceModule: 'm'.repeat(33) } } },
    { verdict: 'refuse', input: { recipe: 'tradeFill', input: samplePurchase } },
    { verdict: 'refuse', input: { recipe: 'deposit', input: samplePurchase } },
    { verdict: 'refuse', input: { recipe: 'earnDeposit', input: { ...samplePosition, amount: '-1' } } },
    { verdict: 'refuse', input: { recipe: 'earnDeposit', input: { ...samplePosition, positionId: 'position-1' } } },
    { verdict: 'refuse', input: { recipe: 'earnWithdraw', input: { ...samplePosition, poolId: undefined } } },
    { verdict: 'refuse', input: { recipe: 'earnPoolFund', input: { ...sampleFund, from: { ownerType: 'house', ownerId: 'fees:bank' } } } },
    { verdict: 'refuse', input: { recipe: 'earnPoolFund', input: { ...sampleFund, fundingId: 'f'.repeat(129) } } },
    { verdict: 'refuse', input: { recipe: 'earnInterest', input: { ...sampleInterest, date: '2026-11-2' } } },
    { verdict: 'refuse', input: { recipe: 'earnInterest', input: { ...sampleInterest, payouts: [{ userId: SAMPLE_USER, amount: 0.5 }] } } },
    { verdict: 'refuse', input: { recipe: 'bankTransfer', input: { ...sampleTransfer, keySpace: undefined } } },
    { verdict: 'refuse', input: { recipe: 'bankTransfer', input: { ...sampleTransfer, keySpace: 'legacy' } } },
    { verdict: 'refuse', input: { recipe: 'bankTransfer', input: { ...sampleTransfer, occurrence: -1 } } },
    { verdict: 'refuse', input: { recipe: 'bankTransfer', input: { ...sampleTransfer, occurrence: '0' } } },
    { verdict: 'refuse', input: { recipe: 'bankTransfer', input: { ...sampleTransfer, transferId: 'a b' } } },
    { verdict: 'refuse', input: { recipe: 'bankTransfer', input: { ...sampleTransfer, amount: 12.5 } } },
    {
      verdict: 'refuse',
      input: { recipe: 'bankTransfer', input: { ...sampleTransfer, to: { ...sampleTransfer.to, kind: 'hold', purpose: 'x' } } },
    },
    {
      verdict: 'refuse',
      input: {
        recipe: 'bankTransfer',
        input: { ...sampleTransfer, to: { ...sampleTransfer.to, ownerType: 'house', ownerId: 'fees:bank' } },
      },
    },
    { verdict: 'refuse', input: { recipe: 'payReceivedHold', input: { ...sampleHold, holdId: 'h'.repeat(120) } } },
    { verdict: 'refuse', input: { recipe: 'payReceivedRelease', input: sampleHold } },
    { verdict: 'refuse', input: { recipe: 'payReceivedReturn', input: { ...sampleHold, heldAmount: '12.5' } } },
    { verdict: 'refuse', input: { recipe: 'feeCharge', input: { ...sampleFee, mode: 'token' } } },
    { verdict: 'refuse', input: { recipe: 'feeCharge', input: { ...sampleFee, chargeId: 'a b' } } },
    { verdict: 'refuse', input: { recipe: 'feeCharge', input: { ...sampleTokenFee, discountBps: 10_000 } } },
    { verdict: 'refuse', input: { recipe: 'feeCharge', input: { ...sampleTokenFee, amount: '80' } } },
    { verdict: 'refuse', input: { recipe: 'chargeEarn', input: { ...sampleEarn, price: { perUnit: null } } } },
    { verdict: 'refuse', input: { recipe: 'chargeEarn', input: { ...sampleEarn, units: '0' } } },
    { verdict: 'refuse', input: { recipe: 'chargeEarn', input: { ...sampleEarn, saleId: 'a:b' } } },
    { verdict: 'refuse', input: { recipe: 'chargeCollect', input: { ...sampleCollect, amount: '-1' } } },
    { verdict: 'refuse', input: { recipe: 'chargeCollect', input: { ...sampleCollect, to: { kind: 'vault', walletId: 'w' } } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, amount: 2.5 } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, amount: '-1' } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, n: '0' } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, amount: '1.0000000000000000001' } } },
    {
      verdict: 'refuse',
      input: { recipe: 'academyPurchase', input: { ...samplePurchase, userId: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' } },
    },
    { verdict: 'refuse', input: { recipe: 'rewardOwe', input: { ...sampleOwe, assetId: 'USDT' } } },
    { verdict: 'refuse', input: { recipe: 'rewardOwe', input: { ...sampleOwe, ceiling: { perCampaign: '1000' } } } },
    { verdict: 'refuse', input: { recipe: 'campaignRewardLock', input: { ...sampleCampaignLock, rewardKey: 'task 1' } } },
    {
      verdict: 'refuse',
      input: {
        recipe: 'rewardPayOut',
        input: {
          rewardId: sampleRewardId,
          from: { kind: 'treasury-wallet', walletId: 'base:ops' },
          toWallet: '0x1',
          chainTx: 'c',
          assetId: 'USDC',
          amount: '5',
        },
      },
    },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, extra: true } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: samplePurchase, idempotencyKey: 'mine' } },
  ],
  output: z.object({
    txId: z.string().min(1),
    /** The recipe's own business key the post was booked under. */
    idempotencyKey: z.string().min(1),
    module: z.string(),
    reason: z.string(),
    hash: z.string().min(1),
    postedAt: z.string(),
    entries: z.array(postedEntry),
  }),
});

export type PostRecipeCall = z.input<typeof LEDGER_POST_RECIPE.input>;
export type PostRecipeReceipt = z.output<typeof LEDGER_POST_RECIPE.output>;

/**
 * The post the door books for a call: the body is checked against the record, then built by the registry recipe. A
 * name the door does not post refuses `ledger.recipe_unknown`; inputs the record or the recipe refuses refuse
 * `ledger.recipe_input_invalid`. Both before anything is read or booked. The server and the in-process poster share it.
 */
export function postRecipeRequest(body: unknown): { readonly recipe: PostRecipeName; readonly request: PostRequest } {
  const named = isRecord(body) ? body.recipe : undefined;
  if (!isPostRecipeName(named)) {
    throw new LedgerError(
      `postRecipe posts only ${POST_RECIPE_NAMES.join(', ')}; got ${JSON.stringify(named ?? null)}`,
      POST_RECIPE_UNKNOWN,
    );
  }
  const parsed = LEDGER_POST_RECIPE.input.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new LedgerError(
      `${named}: ${issue ? `${issue.path.join('.') || '(body)'}: ${issue.message}` : 'invalid'}`,
      POST_RECIPE_INPUT_INVALID,
    );
  }
  try {
    const request = RECIPE_DOORS[named].run(parsed.data.input);
    const stamp = parsed.data.attribution;
    return {
      recipe: named,
      request: stamp ? { ...request, meta: { ...request.meta, ...attributionMeta(stamp) } } : request,
    };
  } catch (err) {
    // The recipe's own refusal (`InvalidEntryError`) or an amount the book cannot hold (`MoneyError`): the caller's inputs.
    if (err instanceof MoneyError || (err instanceof LedgerError && err.code === 'ledger.invalid_entry')) {
      throw new LedgerError(`${named}: ${err.message}`, POST_RECIPE_INPUT_INVALID);
    }
    throw err;
  }
}
