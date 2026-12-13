import { z } from 'zod';
import { isRecord } from '@intafaced/contracts/guards';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { MoneyError, parseAmount, parseUnboundedAmount, sum } from './money.js';
import { rewardsEngine } from './accounts.js';
import { recipes, type RecipeName } from './recipes/index.js';
import { BANK_TRANSFER_KEY_SPACES } from './recipes/bank.js';
import { VENUE_FILL_ID as VENUE_FILL_ID_PATTERN } from './recipes/builder-fee.js';
import { CAMPAIGN_REWARD_KEY_MAX } from './recipes/campaign-lock.js';
import { REWARD_ASSET, REWARD_CEILING_EXCEEDED_CODE, REWARD_CEILING_UNSET_CODE } from './recipes/reward-owed.js';
import { FEE_SHARE_EXCEEDED_CODE, FEE_SHARE_OVER_CLAIM_CODE, FEE_SHARE_RATE_UNSET_CODE } from './recipes/fee-share-owed.js';
import { MERCHANT_FEE_UNSET_CODE } from './recipes/merchant-fee.js';
import { PARTNER_FEE_RATE_UNSET_CODE } from './recipes/partner-fee.js';
import { LedgerError, type PostRequest } from './types.js';

const AMOUNT = z
  .string()
  .max(64)
  .regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/);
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

const MODULE = z
  .string()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
const REF = z
  .string()
  .max(128)
  .regex(/^[^\s:]+$/);
const CHARGE_ID = z
  .string()
  .max(128)
  .regex(/^[^\s]+$/);
const REASON = z
  .string()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);

const TRANSFER_ID = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[^\s]+$/);
const OCCURRENCE = z.number().int().min(0).max(2_147_483_647);
const HOLD_ID = z
  .string()
  .min(1)
  .max(119)
  .regex(/^[^\s]+$/);
const ACCOUNT_ASSET = z
  .string()
  .min(1)
  .max(16)
  .regex(/^[^\s]+$/);
const RAIL_OWNER = z
  .string()
  .max(128)
  .regex(/^rail:[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
const BANK_ACCOUNT = z.discriminatedUnion('ownerType', [
  z.object({ ownerType: z.enum(['user', 'subaccount']), ownerId: UUID, assetId: ACCOUNT_ASSET, kind: z.literal('available') }).strict(),
  z.object({ ownerType: z.literal('treasury'), ownerId: RAIL_OWNER, assetId: ACCOUNT_ASSET, kind: z.literal('available') }).strict(),
]);

const FUNDING_ID = z.string().min(1).max(128);
const ACCRUAL_DATE = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);

interface RecipeDoor {
  readonly wire: z.ZodObject | z.ZodDiscriminatedUnion;
  readonly run: (input: unknown) => PostRequest;
}

function door<S extends z.ZodObject>(wire: S, build: (input: z.output<S>) => PostRequest): RecipeDoor & { readonly wire: z.ZodObject } {
  return { wire, run: (input) => build(wire.parse(input)) };
}

const academyFields = { course: COURSE, userId: UUID, n: COUNTER, assetId: ASSET, amount: AMOUNT, paymentId: CHAIN_TX };
const academyPurchaseWire = z.object({ ...academyFields, to: PLACE }).strict();
const academyRefundWire = z.object({ ...academyFields, from: PLACE }).strict();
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
const payReceivedReleaseWire = z.object({ ...receivedHoldFields, heldAmount: AMOUNT }).strict();
const payReceivedReturnWire = z.object({ ...receivedHoldFields, heldAmount: AMOUNT, payerUserId: UUID }).strict();
const earnPositionWire = z.object({ positionId: UUID, poolId: UUID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const earnPoolFundWire = z.object({ poolId: UUID, fundingId: FUNDING_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const earnInterestWire = z
  .object({
    poolId: UUID,
    date: ACCRUAL_DATE,
    assetId: ACCOUNT_ASSET,
    payouts: z.array(z.object({ userId: UUID, amount: AMOUNT }).strict()),
  })
  .strict();

const SEQUENCE = z.number().int().min(0).max(2_147_483_647);
const loanCollateralWire = z
  .object({ loanId: UUID, userId: UUID, collateralAssetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
const loanDrawWire = z.object({ loanId: UUID, userId: UUID, debtAssetId: ACCOUNT_ASSET, principal: AMOUNT }).strict();
const loanRepayWire = z
  .object({ loanId: UUID, userId: UUID, debtAssetId: ACCOUNT_ASSET, principal: AMOUNT, interest: AMOUNT, sequence: SEQUENCE })
  .strict();
const loanReserveFundWire = z.object({ fundingId: FUNDING_ID, debtAssetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const MARKET_MAKER = z
  .object({ ownerType: z.literal('house'), ownerId: z.literal('market-maker'), assetId: ACCOUNT_ASSET, kind: z.literal('available') })
  .strict();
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
const loanBadDebtWire = z.object({ loanId: UUID, debtAssetId: ACCOUNT_ASSET, shortfall: AMOUNT }).strict();

const SPACE_ACCOUNT = z
  .object({ ownerType: z.enum(['user', 'subaccount']), ownerId: UUID, assetId: ACCOUNT_ASSET, kind: z.literal('available') })
  .strict();
const businessApprovalHoldWire = z.object({ approvalId: UUID, from: SPACE_ACCOUNT, amount: AMOUNT }).strict();
const businessApprovalSettleWire = z.object({ approvalId: UUID, from: SPACE_ACCOUNT, to: SPACE_ACCOUNT, amount: AMOUNT }).strict();
const PAYROLL_ID = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
const businessPayrollWire = z
  .object({
    payrollId: PAYROLL_ID,
    from: SPACE_ACCOUNT,
    recipients: z.array(z.object({ to: SPACE_ACCOUNT, amount: AMOUNT }).strict()),
  })
  .strict();

const RAIL = z
  .string()
  .max(123)
  .regex(/^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
const RAIL_REF = z.string().min(1).max(256);
const depositWire = z.object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, railRef: RAIL_REF }).strict();
const DEPOSIT_ID = z
  .string()
  .min(1)
  .max(184)
  .regex(/^[^\s]+$/);
const depositReverseWire = z
  .object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, railRef: RAIL_REF, depositId: DEPOSIT_ID })
  .strict();
const WITHDRAWAL_ID = z
  .string()
  .min(1)
  .max(119)
  .regex(/^[^\s]+$/);
const withdrawWire = z
  .object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, withdrawalId: WITHDRAWAL_ID, fee: AMOUNT.optional() })
  .strict();
const withdrawReturnedWire = z
  .object({ userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, rail: RAIL, withdrawalId: WITHDRAWAL_ID })
  .strict();
const withdrawInput = (i: z.infer<typeof withdrawWire>) => {
  const { fee, ...rest } = i;
  const amount = parseAmount(i.amount);
  if (fee === undefined) return { ...rest, amount };
  const parsedFee = parseAmount(fee);
  parseAmount(sum([amount, parsedFee]));
  return { ...rest, amount, fee: parsedFee };
};
const DISPUTE_ID = z.string().min(1).max(180);
const PAYMENT_REF = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
const MERCHANT_ID = z
  .string()
  .max(114)
  .regex(/^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
const chargebackFields = { disputeId: DISPUTE_ID, paymentId: PAYMENT_REF, merchantId: MERCHANT_ID, assetId: ACCOUNT_ASSET, rail: RAIL };
const chargebackWire = z
  .object({
    ...chargebackFields,
    merchantUserId: UUID,
    fromClearing: AMOUNT,
    fromMerchantBalance: AMOUNT,
    settledPot: z.enum(['proceeds', 'user']).optional(),
  })
  .strict();
const chargebackInput = (i: z.infer<typeof chargebackWire>) => {
  const fromClearing = parseAmount(i.fromClearing);
  const fromMerchantBalance = parseAmount(i.fromMerchantBalance);
  parseAmount(sum([fromClearing, fromMerchantBalance]));
  return { ...i, fromClearing, fromMerchantBalance };
};
const chargebackShortfallWire = z.object({ ...chargebackFields, amount: AMOUNT }).strict();
const CONVERSION_ID = z
  .string()
  .min(1)
  .max(117)
  .regex(/^[^\s]+$/);
const FX_VENUE_ID = z
  .string()
  .max(122)
  .regex(/^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$/);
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
const fxConversionHoldWire = z.object(fxConversionHoldFields).strict();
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
const fxConversionWire = z.object(fxConversionFields).strict();
const fxConversionInput = (i: z.infer<typeof fxConversionWire>) => {
  const fromAmount = parseAmount(i.fromAmount);
  const toAmount = parseAmount(i.toAmount);
  const feeAmount = parseAmount(i.feeAmount);
  const spreadAmount = parseAmount(i.spreadAmount);
  parseAmount(sum([toAmount, feeAmount, spreadAmount]));
  return { ...i, fromAmount, toAmount, feeAmount, spreadAmount };
};
const fxConversionLateFillWire = z
  .object({ ...fxConversionFields, auditId: CONVERSION_AUDIT_ID, funding: z.enum(['merchant', 'inventory']) })
  .strict();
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
const FEE_RATE_BPS = z.object({ bps: z.number().int().min(0).max(10_000).nullable() }).strict();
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
const REFUND_ID = z.string().min(1).max(180);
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
const REWARD_ID = z
  .string()
  .min(1)
  .max(193)
  .regex(/^[^\s]+$/);
const rewardPayWire = z.object({ rewardId: REWARD_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, reason: REASON }).strict();
const WINDOW_ID = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
const FEE_MODULE = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const sweepFeesWire = z.object({ windowId: WINDOW_ID, sourceModule: FEE_MODULE, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const merchantSettlementWire = z
  .object({
    merchantId: MERCHANT_ID,
    window: WINDOW_ID,
    assetId: ACCOUNT_ASSET,
    gross: AMOUNT,
    fee: AMOUNT,
  })
  .strict();
const merchantProceedsPayoutWire = z
  .object({
    merchantId: MERCHANT_ID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    rail: RAIL,
    withdrawalId: WITHDRAWAL_ID,
  })
  .strict();

const STAFF_SEQUENCE = z.string().regex(/^[1-9][0-9]{0,18}$/);
const STAFF_APPROVAL_ID = z.string().min(1).max(128);
const staffHoldFields = { holdNo: STAFF_SEQUENCE, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT };
const staffHoldPlaceWire = z.object(staffHoldFields).strict();
const staffHoldReleaseWire = z
  .object({
    ...staffHoldFields,
    releaseNo: STAFF_SEQUENCE,
    cause: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('approval'), approvalId: STAFF_APPROVAL_ID }).strict(),
      z.object({ kind: z.literal('expiry'), expiresAt: z.string().max(64) }).strict(),
    ]),
  })
  .strict();
const staffHoldConfirmWire = z
  .object({
    ...staffHoldFields,
    heldRemaining: AMOUNT,
    attempt: STAFF_SEQUENCE,
    approvalId: STAFF_APPROVAL_ID,
    confirmAccount: z.string().max(64),
  })
  .strict();

const stakeWire = z
  .object({ stakeId: UUID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, tier: z.enum(['flex', 'm3', 'm12']) })
  .strict();
const BURN_RUN_ID = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[^\s]+$/);
const burnWire = z.object({ runId: BURN_RUN_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const mintEmissionWire = z.object({ epoch: z.number().int().min(0).max(2_147_483_647), assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();

const CAMPAIGN_REWARD_KEY = z
  .string()
  .min(1)
  .max(CAMPAIGN_REWARD_KEY_MAX)
  .regex(/^[^\s]+$/);
const campaignLockWire = z.object({ rewardKey: CAMPAIGN_REWARD_KEY, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const CAMPAIGN_ID = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^\s]+$/);
const REWARD_DECISION_ID = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\s]+$/);
const OWN_REFERENCE = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
const REWARD_USDC = z.literal(REWARD_ASSET);
const campaignBudgetFundWire = z
  .object({ campaignId: CAMPAIGN_ID, decisionId: OWN_REFERENCE, assetId: REWARD_USDC, amount: AMOUNT })
  .strict();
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
const rewardReclaimWire = z
  .object({ campaignId: CAMPAIGN_ID, rewardId: REWARD_DECISION_ID, caseId: OWN_REFERENCE, assetId: REWARD_USDC, amount: AMOUNT })
  .strict();

const escrowFields = { tradeId: UUID, sellerId: UUID, buyerId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT };
const escrowLockWire = z.object(escrowFields).strict();
const escrowReleaseWire = z.object({ ...escrowFields, feeBps: z.number().int().min(0).max(9_999) }).strict();
const escrowRefundWire = z.object({ ...escrowFields, resolution: z.string().min(1).max(256) }).strict();

const marketFields = { purchaseId: UUID, listingId: UUID, buyerId: UUID, assetId: ACCOUNT_ASSET };
const COMMISSION_BPS = z.number().int().min(0).max(9_999);
const marketPurchaseWire = z.object({ ...marketFields, vendorUserId: UUID, price: AMOUNT, commissionBps: COMMISSION_BPS }).strict();
const marketPurchaseHoldWire = z.object({ ...marketFields, amount: AMOUNT }).strict();
const marketPurchaseRefundWire = z
  .object({ ...marketFields, amount: AMOUNT, refundNo: z.number().int().min(1).max(2_147_483_647) })
  .strict();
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

const VENUE_ID = z
  .string()
  .max(32)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
const VENUE_REF = z
  .string()
  .max(128)
  .regex(/^[^\s:]+$/);
const VENUE_FILL_ID = z.string().max(128).regex(VENUE_FILL_ID_PATTERN);
const builderFeeEarnWire = z
  .object({
    venueId: VENUE_ID,
    venueAccount: VENUE_REF,
    fillId: VENUE_FILL_ID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    userId: z
      .string()
      .max(128)
      .regex(/^[^\s]+$/),
  })
  .strict();
const builderFeeReceiveWire = z.object({ venueId: VENUE_ID, claimId: VENUE_REF, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const OWN_FUNDS_COST = z.object({ kind: z.enum(['venue-withdrawal-fee', 'network-fee']), paidTo: PLACE_ID, amount: AMOUNT }).strict();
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

const feeShareBudgetFundWire = z
  .object({ venueId: VENUE_ID, claimId: VENUE_REF, assetId: ACCOUNT_ASSET, claimAmount: AMOUNT, amount: AMOUNT })
  .strict();
const feeShareOweWire = z
  .object({
    venueId: VENUE_ID,
    venueAccount: VENUE_REF,
    fillId: VENUE_FILL_ID,
    recipient: z.object({ kind: z.enum(['lead-trader', 'affiliate']), userId: UUID }).strict(),
    assetId: ACCOUNT_ASSET,
    feeEarned: AMOUNT,
    rate: z.object({ bps: z.number().int().min(0).max(10_000).nullable() }).strict(),
    amount: AMOUNT,
    sharedSoFarOnFill: AMOUNT,
  })
  .strict();

const ORDER_ID = UUID;
const orderHoldWire = z.object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const orderHoldReleaseWire = z
  .object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
const buybackOrderHoldWire = z.object({ orderId: ORDER_ID, quoteAsset: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const buybackOrderHoldReleaseWire = z.object({ orderId: ORDER_ID, quoteAsset: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE }).strict();
const marketMakerOrderHoldWire = z.object({ orderId: ORDER_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const marketMakerOrderHoldReleaseWire = z
  .object({ orderId: ORDER_ID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
const FILL_FEE_BPS = z.number().int().min(0).max(9_999);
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
const tradeFillMakerRebateWire = tradeFillWire.extend({ makerRebateBps: FILL_FEE_BPS }).strict();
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
const positionIdText = (limit: number) =>
  z
    .string()
    .min(1)
    .max(limit)
    .regex(/^[^\s]+$/);
const futuresMarginLockWire = z.object({ positionId: positionIdText(128), userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const futuresMarginAddWire = z
  .object({ positionId: positionIdText(128), userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
const futuresOrderMarginHoldWire = z.object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const futuresOrderMarginReleaseWire = z
  .object({ orderId: ORDER_ID, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT, sequence: SEQUENCE })
  .strict();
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
    parseAmount(sum(payouts.map((p) => p.amount)));
    return recipes.earnInterest({ ...i, payouts });
  }),
  loanCollateralLock: door(loanCollateralWire, (i) => recipes.loanCollateralLock({ ...i, amount: parseAmount(i.amount) })),
  loanCollateralRelease: door(loanCollateralWire, (i) => recipes.loanCollateralRelease({ ...i, amount: parseAmount(i.amount) })),
  loanDraw: door(loanDrawWire, (i) => recipes.loanDraw({ ...i, principal: parseAmount(i.principal) })),
  loanRepay: door(loanRepayWire, (i) => {
    const principal = parseAmount(i.principal);
    const interest = parseAmount(i.interest);
    parseAmount(principal + interest);
    return recipes.loanRepay({ ...i, principal, interest });
  }),
  loanReserveFund: door(loanReserveFundWire, (i) => recipes.loanReserveFund({ ...i, amount: parseAmount(i.amount) })),
  loanLiquidate: door(loanLiquidateWire, (i) => {
    const interestRepaid = parseAmount(i.interestRepaid);
    const penalty = parseAmount(i.penalty);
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

export const POST_RECIPE_UNKNOWN = 'ledger.recipe_unknown';
export const POST_RECIPE_INPUT_INVALID = 'ledger.recipe_input_invalid';

const ATTRIBUTION_ID = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\s]+$/);
const STAMP = z.union([
  z.object({ sessionId: ATTRIBUTION_ID, apiKeyId: ATTRIBUTION_ID.nullable() }).strict(),
  z.object({ sessionId: z.literal(null), apiKeyId: ATTRIBUTION_ID }).strict(),
]);
const FILL_STAMP = z.object({ maker: STAMP, taker: STAMP }).strict();
const ATTRIBUTION = z.union([STAMP, FILL_STAMP]);
export type PostRecipeAttribution = z.output<typeof STAMP>;
export type PostRecipeFillAttribution = z.output<typeof FILL_STAMP>;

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
  amount: z.string(),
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
    {
      verdict: 'accept',
      input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, fillId: '1797158544158:BTC:130201961300938' } },
    },
    { verdict: 'accept', input: { recipe: 'builderFeeReceive', input: sampleBuilderClaim } },
    { verdict: 'accept', input: { recipe: 'ownFundsMove', input: sampleOwnFundsMove } },
    { verdict: 'accept', input: { recipe: 'feeShareBudgetFund', input: sampleFeeShareFund } },
    { verdict: 'accept', input: { recipe: 'feeShareOwe', input: sampleFeeShareOwe } },
    { verdict: 'accept', input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, fillId: '1797158544158:BTC:130201961300938' } } },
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
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, fillId: 'fill 1' } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, venueId: 'Test-Venue' } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, venueAccount: `0x${'aa'.repeat(20)}:1` } } },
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
    if (err instanceof MoneyError || (err instanceof LedgerError && err.code === 'ledger.invalid_entry')) {
      throw new LedgerError(`${named}: ${err.message}`, POST_RECIPE_INPUT_INVALID);
    }
    throw err;
  }
}
