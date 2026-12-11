import { formatAmount, mulBps, parseAmount, sub, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import {
  bankTransfer,
  earnDeposit,
  earnWithdraw,
  earnPoolFund,
  earnInterest,
  businessApprovalHold,
  businessApprovalRelease,
  businessApprovalSettle,
  businessPayroll,
} from './bank.js';
import { loanCollateralLock, loanCollateralRelease, loanDraw, loanRepay, loanLiquidate, loanBadDebt, loanReserveFund } from './loans.js';
import { chargebackOpen, chargebackShortfall, chargebackWon, chargebackShortfallRecovered } from './chargeback.js';
import { orderHoldAmend } from './order-hold-amend.js';
import { futuresOrderMarginApply, futuresOrderMarginHold, futuresOrderMarginRelease } from './futures-order-margin.js';
import { subAccountTransfer } from './sub-accounts.js';
import { payReceivedHold, payReceivedRelease, payReceivedReturn } from './pay-received-hold.js';
import { bankTransferReversal } from './bank-transfer-reversal.js';
import { staffHoldConfirm, staffHoldPlace, staffHoldRelease } from './staff-hold.js';
import { campaignRewardForfeit, campaignRewardLock, campaignRewardUnlock } from './campaign-lock.js';
import { marketListingFee, marketPremiumPlacement, marketPurchase } from './market.js';
import { marketPurchaseHold, marketPurchaseRefund, marketPurchaseRelease } from './market-escrow.js';
import { buybackOrderHold, buybackOrderHoldRelease, buybackTakerFill } from './buyback.js';
import { fxConversion, fxConversionHold, fxConversionLateFill, fxConversionRelease, fxConversionReverse } from './conversion.js';
import { tradeFillFeeCorrection } from './fill-correction.js';
import { tradeFillMakerRebate } from './fill-rebate.js';
import { builderFeeEarn, builderFeeReceive } from './builder-fee.js';
import { ownFundsMove } from './own-funds.js';
import { campaignBudgetFund, rewardOwe, rewardPayOut, rewardReclaim } from './reward-owed.js';
import { feeShareBudgetFund, feeShareOwe, feeSharePayOut } from './fee-share-owed.js';
import { chargeCollect, chargeEarn } from './charge.js';
import { academyPurchase, academyPurchaseRefund } from './academy-purchase.js';
import { partnerFeeEarn, partnerFeeSettle } from './partner-fee.js';
import { merchantFeeEarn } from './merchant-fee.js';
import { feeGiveBackOwe, feeGiveBackPayOut } from './fee-giveback.js';
import {
  assertEscrowDisputeRuling,
  assertEscrowRefundResolution,
  disputeRulingMeta,
  type EscrowDisputeRuling,
} from './escrow-dispute-law.js';
import {
  burnAccount,
  futuresLossSink,
  houseFees,
  merchantClearing,
  merchantProceeds,
  merchantProceedsPayoutHold as merchantProceedsPayoutHoldAccount,
  mintBoundary,
  orderHoldAccount,
  positionCollateralAccount,
  subAccountAvailable,
  subAccountPositionCollateral,
  insuranceFund,
  railBoundary,
  marketMaker,
  marketMakerOrderHoldAccount,
  rewardsEngine,
  userAvailable,
  tradeEscrowAccount,
  tokenStakeAccount,
  withdrawalHoldAccount,
} from '../accounts.js';

export type { EscrowDisputeRuling } from './escrow-dispute-law.js';
export { NATURAL_PERSON_ID, isNaturalPersonId, assertEscrowDisputeRuling, assertEscrowRefundResolution } from './escrow-dispute-law.js';
export { refusePostedFillPriceEdit, tradeFillFeeCorrection, type TradeFillFeeCorrectionInput } from './fill-correction.js';
export {
  OPERATOR_REVERSAL_MODULE,
  OPERATOR_REVERSAL_REASON,
  operatorReversalKey,
  operatorReverse,
  type OperatorReverseInput,
} from './operator-reverse.js';
export { makerRebateFor, tradeFillMakerRebate, type MakerRebate, type TradeFillMakerRebateInput } from './fill-rebate.js';
export {
  BUILDER_FEE_MODULE,
  BUILDER_FEE_POT,
  builderFeeEarn,
  earnedBuilderFeeKey,
  builderFeePayoutKey,
  builderFeeReceive,
  type BuilderFeeEarnInput,
  type BuilderFeeReceiveInput,
} from './builder-fee.js';
export {
  OWN_FUNDS_MODULE,
  ownFundsMove,
  ownFundsMoveKey,
  ownFundsPlaceAccount,
  type OwnFundsMoveInput,
  type OwnFundsMoveCost,
  type OwnFundsPlace,
} from './own-funds.js';
export {
  REWARD_ASSET,
  REWARD_CEILING_UNSET,
  REWARD_CEILING_UNSET_CODE,
  REWARD_CEILING_EXCEEDED_CODE,
  RewardCeilingUnsetError,
  RewardCeilingExceededError,
  campaignBudgetAccount,
  rewardOwedAccount,
  type RewardCeiling,
} from './reward-owed.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function namedSubAccount(subAccountId: string | undefined): string {
  return subAccountId?.trim() ?? '';
}

function depositCreditedAccount(input: { userId: string; assetId: string; subAccountId?: string }): AccountRef {
  const subAccountId = namedSubAccount(input.subAccountId);
  if (subAccountId) return subAccountAvailable(subAccountId, input.assetId);
  return userAvailable(input.userId, input.assetId);
}

function assertDepositConfirmed(input: { confirmed?: boolean }): void {
  if (input.confirmed === false) throw new InvalidEntryError('An unconfirmed deposit credits no pot');
}

function marginPots(input: { userId: string; assetId: string; positionId: string; subAccountId?: string }): {
  subAccountId: string;
  available: AccountRef;
  collateral: AccountRef;
} {
  const subAccountId = namedSubAccount(input.subAccountId);
  if (subAccountId) {
    return {
      subAccountId,
      available: subAccountAvailable(subAccountId, input.assetId),
      collateral: subAccountPositionCollateral(subAccountId, input.assetId, input.positionId),
    };
  }
  return {
    subAccountId: '',
    available: userAvailable(input.userId, input.assetId),
    collateral: positionCollateralAccount(input.userId, input.assetId, input.positionId),
  };
}

export interface DepositInput {
  userId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  railRef: string;
  subAccountId?: string;
  confirmed?: boolean;
}

export function deposit(input: DepositInput): PostRequest {
  requirePositive('deposit amount', input.amount);
  assertDepositConfirmed(input);
  const subAccountId = namedSubAccount(input.subAccountId);
  return {
    idempotencyKey: `deposit:${input.rail}:${input.railRef}`,
    module: 'ledger',
    reason: 'deposit.credited',
    meta: { rail: input.rail, railRef: input.railRef, ...(subAccountId ? { subAccountId } : {}) },
    entries: [credit(railBoundary(input.rail, input.assetId), input.amount), debit(depositCreditedAccount(input), input.amount)],
  };
}

export interface DepositReverseInput extends DepositInput {
  depositId: string;
}

export function depositReverse(input: DepositReverseInput): PostRequest {
  requirePositive('deposit reversal amount', input.amount);
  assertDepositConfirmed(input);
  const depositId = input.depositId.trim();
  if (!depositId) throw new InvalidEntryError('deposit reversal requires a deposit id');
  const subAccountId = namedSubAccount(input.subAccountId);
  return {
    idempotencyKey: `deposit.reverse:${depositId}`,
    module: 'ledger',
    reason: 'deposit.reversed',
    meta: { rail: input.rail, railRef: input.railRef, depositId, ...(subAccountId ? { subAccountId } : {}) },
    entries: [debit(railBoundary(input.rail, input.assetId), input.amount), credit(depositCreditedAccount(input), input.amount)],
  };
}

export interface WithdrawInput {
  userId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  withdrawalId: string;
  fee?: Amount;
}

function withdrawFee(input: WithdrawInput): Amount | null {
  if (input.fee === undefined || input.fee === 0n) return null;
  requirePositive('withdrawal fee', input.fee);
  return input.fee;
}

function withdrawTotal(input: WithdrawInput): Amount {
  const fee = withdrawFee(input);
  return fee === null ? input.amount : input.amount + fee;
}

function withdrawMeta(input: WithdrawInput): Record<string, string> {
  const fee = withdrawFee(input);
  return { rail: input.rail, withdrawalId: input.withdrawalId, ...(fee === null ? {} : { fee: formatAmount(fee) }) };
}

export function marketMakerSeedFund(input: {
  assetId: string;
  amount: Amount;
  seedId: string;
  rail?: string;
}): PostRequest {
  requirePositive('market-maker seed amount', input.amount);
  const rail = input.rail ?? 'mm-seed';
  return {
    idempotencyKey: `mm.seed.fund:${input.seedId}:${input.assetId}`,
    module: 'trade',
    reason: 'mm.seed.funded',
    meta: { seedId: input.seedId, rail },
    entries: [credit(railBoundary(rail, input.assetId), input.amount), debit(marketMaker(input.assetId), input.amount)],
  };
}

export function withdrawHold(input: WithdrawInput): PostRequest {
  requirePositive('withdrawal amount', input.amount);
  const total = withdrawTotal(input);
  return {
    idempotencyKey: `withdraw.hold:${input.withdrawalId}`,
    module: 'ledger',
    reason: 'withdraw.held',
    meta: withdrawMeta(input),
    entries: [
      credit(userAvailable(input.userId, input.assetId), total),
      debit(withdrawalHoldAccount(input.userId, input.assetId, input.withdrawalId), total),
    ],
  };
}

export function withdrawSettle(input: WithdrawInput): PostRequest {
  requirePositive('withdrawal amount', input.amount);
  const total = withdrawTotal(input);
  return {
    idempotencyKey: `withdraw.settle:${input.withdrawalId}`,
    module: 'ledger',
    reason: 'withdraw.settled',
    meta: withdrawMeta(input),
    entries: [
      credit(withdrawalHoldAccount(input.userId, input.assetId, input.withdrawalId), total),
      debit(railBoundary(input.rail, input.assetId), input.amount),
      ...(withdrawFee(input) === null ? [] : [debit(houseFees('pay', input.assetId), withdrawFee(input)!)]),
    ],
  };
}

export function withdrawReverse(input: WithdrawInput): PostRequest {
  requirePositive('withdrawal amount', input.amount);
  const total = withdrawTotal(input);
  return {
    idempotencyKey: `withdraw.reverse:${input.withdrawalId}`,
    module: 'ledger',
    reason: 'withdraw.reversed',
    meta: withdrawMeta(input),
    entries: [
      credit(withdrawalHoldAccount(input.userId, input.assetId, input.withdrawalId), total),
      debit(userAvailable(input.userId, input.assetId), total),
    ],
  };
}

export function withdrawReturned(input: WithdrawInput): PostRequest {
  requirePositive('returned withdrawal amount', input.amount);
  if (withdrawFee(input) !== null) throw new InvalidEntryError('a returned withdrawal carries no fee; return only what was sent');
  const withdrawalId = input.withdrawalId;
  if (!withdrawalId || withdrawalId.trim() !== withdrawalId) {
    throw new InvalidEntryError('withdrawalId is required, with no surrounding spaces');
  }
  return {
    idempotencyKey: `withdraw.returned:${withdrawalId}`,
    module: 'ledger',
    reason: 'withdraw.returned',
    meta: { rail: input.rail, withdrawalId },
    entries: [
      credit(railBoundary(input.rail, input.assetId), input.amount),
      debit(userAvailable(input.userId, input.assetId), input.amount),
    ],
  };
}

export interface TradeFillInput {
  fillId: string;
  makerId: string;
  takerId: string;
  makerOrderId: string;
  takerOrderId: string;
  baseAsset: string;
  quoteAsset: string;
  qty: Amount;
  quoteAmount: Amount;
  takerSide: 'buy' | 'sell';
  makerFeeBps: number;
  takerFeeBps: number;
}

export function tradeFill(input: TradeFillInput): PostRequest {
  requirePositive('fill qty', input.qty);
  requirePositive('fill quote amount', input.quoteAmount);

  const takerBuys = input.takerSide === 'buy';

  const takerPaysAsset = takerBuys ? input.quoteAsset : input.baseAsset;
  const takerPaysAmount = takerBuys ? input.quoteAmount : input.qty;
  const makerPaysAsset = takerBuys ? input.baseAsset : input.quoteAsset;
  const makerPaysAmount = takerBuys ? input.qty : input.quoteAmount;

  const takerFee = mulBps(makerPaysAmount, input.takerFeeBps);
  const makerFee = mulBps(takerPaysAmount, input.makerFeeBps);

  const takerReceives = sub(makerPaysAmount, takerFee);
  const makerReceives = sub(takerPaysAmount, makerFee);

  if (takerReceives <= 0n || makerReceives <= 0n) {
    throw new InvalidEntryError('Fee exceeds fill value — check fee bps configuration');
  }

  const entries: EntryInput[] = [
    credit(orderHoldAccount(input.takerId, takerPaysAsset, input.takerOrderId), takerPaysAmount),
    debit(userAvailable(input.makerId, takerPaysAsset), makerReceives),
    ...(makerFee > 0n ? [debit(houseFees('trade', takerPaysAsset), makerFee)] : []),

    credit(orderHoldAccount(input.makerId, makerPaysAsset, input.makerOrderId), makerPaysAmount),
    debit(userAvailable(input.takerId, makerPaysAsset), takerReceives),
    ...(takerFee > 0n ? [debit(houseFees('trade', makerPaysAsset), takerFee)] : []),
  ];

  return {
    idempotencyKey: `trade.fill:${input.fillId}`,
    module: 'trade',
    reason: 'trade.fill',
    meta: {
      fillId: input.fillId,
      takerSide: input.takerSide,
      makerFeeBps: input.makerFeeBps,
      takerFeeBps: input.takerFeeBps,
      makerOrderId: input.makerOrderId,
      takerOrderId: input.takerOrderId,
    },
    entries,
  };
}

export interface OrderHoldInput {
  orderId: string;
  userId: string;
  assetId: string;
  amount: Amount;
}

export function orderHold(input: OrderHoldInput): PostRequest {
  requirePositive('order hold amount', input.amount);
  return {
    idempotencyKey: `order.hold:${input.orderId}`,
    module: 'trade',
    reason: 'order.hold',
    meta: { orderId: input.orderId },
    entries: [
      credit(userAvailable(input.userId, input.assetId), input.amount),
      debit(orderHoldAccount(input.userId, input.assetId, input.orderId), input.amount),
    ],
  };
}

export function orderHoldRelease(input: OrderHoldInput & { sequence?: number }): PostRequest {
  requirePositive('order release amount', input.amount);
  return {
    idempotencyKey: `order.release:${input.orderId}:${input.sequence ?? 0}`,
    module: 'trade',
    reason: 'order.hold.released',
    meta: { orderId: input.orderId },
    entries: [
      credit(orderHoldAccount(input.userId, input.assetId, input.orderId), input.amount),
      debit(userAvailable(input.userId, input.assetId), input.amount),
    ],
  };
}

export interface MarketMakerOrderHoldInput {
  orderId: string;
  assetId: string;
  amount: Amount;
}

export function marketMakerOrderHold(input: MarketMakerOrderHoldInput): PostRequest {
  requirePositive('mm order hold amount', input.amount);
  return {
    idempotencyKey: `order.hold.mm:${input.orderId}`,
    module: 'trade',
    reason: 'order.hold.mm',
    meta: { orderId: input.orderId, house: 'market-maker' },
    entries: [
      credit(marketMaker(input.assetId), input.amount),
      debit(marketMakerOrderHoldAccount(input.assetId, input.orderId), input.amount),
    ],
  };
}

export function marketMakerOrderHoldRelease(input: MarketMakerOrderHoldInput & { sequence?: number }): PostRequest {
  requirePositive('mm order release amount', input.amount);
  return {
    idempotencyKey: `order.release.mm:${input.orderId}:${input.sequence ?? 0}`,
    module: 'trade',
    reason: 'order.hold.mm.released',
    meta: { orderId: input.orderId, house: 'market-maker' },
    entries: [
      credit(marketMakerOrderHoldAccount(input.assetId, input.orderId), input.amount),
      debit(marketMaker(input.assetId), input.amount),
    ],
  };
}

export interface MarketMakerMakerFillInput {
  fillId: string;
  takerId: string;
  makerOrderId: string;
  takerOrderId: string;
  baseAsset: string;
  quoteAsset: string;
  qty: Amount;
  quoteAmount: Amount;
  takerSide: 'buy' | 'sell';
  makerFeeBps: number;
  takerFeeBps: number;
  product?: 'convert';
}

export function marketMakerMakerFill(input: MarketMakerMakerFillInput): PostRequest {
  requirePositive('fill qty', input.qty);
  requirePositive('fill quote amount', input.quoteAmount);

  const takerBuys = input.takerSide === 'buy';
  const takerPaysAsset = takerBuys ? input.quoteAsset : input.baseAsset;
  const takerPaysAmount = takerBuys ? input.quoteAmount : input.qty;
  const makerPaysAsset = takerBuys ? input.baseAsset : input.quoteAsset;
  const makerPaysAmount = takerBuys ? input.qty : input.quoteAmount;

  const takerFee = mulBps(makerPaysAmount, input.takerFeeBps);
  const makerFee = mulBps(takerPaysAmount, input.makerFeeBps);
  const takerReceives = sub(makerPaysAmount, takerFee);
  const makerReceives = sub(takerPaysAmount, makerFee);

  if (takerReceives <= 0n || makerReceives <= 0n) {
    throw new InvalidEntryError('Fee exceeds fill value — check fee bps configuration');
  }

  const entries: EntryInput[] = [
    credit(orderHoldAccount(input.takerId, takerPaysAsset, input.takerOrderId), takerPaysAmount),
    debit(marketMaker(takerPaysAsset), makerReceives),
    ...(makerFee > 0n ? [debit(houseFees('trade', takerPaysAsset), makerFee)] : []),

    credit(marketMakerOrderHoldAccount(makerPaysAsset, input.makerOrderId), makerPaysAmount),
    debit(userAvailable(input.takerId, makerPaysAsset), takerReceives),
    ...(takerFee > 0n ? [debit(houseFees('trade', makerPaysAsset), takerFee)] : []),
  ];

  return {
    idempotencyKey: `trade.fill.mm-maker:${input.fillId}`,
    module: 'trade',
    reason: 'trade.fill.mm_maker',
    meta: {
      fillId: input.fillId,
      takerSide: input.takerSide,
      makerFeeBps: input.makerFeeBps,
      takerFeeBps: input.takerFeeBps,
      makerOrderId: input.makerOrderId,
      takerOrderId: input.takerOrderId,
      house: 'market-maker',
      ...(input.product === undefined ? {} : { product: input.product }),
    },
    entries,
  };
}

export interface FuturesMarginInput {
  positionId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  subAccountId?: string;
}

export function futuresMarginLock(input: FuturesMarginInput): PostRequest {
  requirePositive('futures margin lock amount', input.amount);
  const pots = marginPots(input);
  return {
    idempotencyKey: `futures.margin.lock:${input.positionId}`,
    module: 'trade',
    reason: 'futures.margin.lock',
    meta: { positionId: input.positionId, ...(pots.subAccountId ? { subAccountId: pots.subAccountId } : {}) },
    entries: [credit(pots.available, input.amount), debit(pots.collateral, input.amount)],
  };
}

export function futuresMarginAdd(input: FuturesMarginInput & { sequence: number }): PostRequest {
  requirePositive('futures margin add amount', input.amount);
  if (input.sequence < 1) throw new InvalidEntryError('futures margin add sequence must be >= 1');
  const pots = marginPots(input);
  return {
    idempotencyKey: `futures.margin.add:${input.positionId}:${input.sequence}`,
    module: 'trade',
    reason: 'futures.margin.add',
    meta: {
      positionId: input.positionId,
      sequence: input.sequence,
      ...(pots.subAccountId ? { subAccountId: pots.subAccountId } : {}),
    },
    entries: [credit(pots.available, input.amount), debit(pots.collateral, input.amount)],
  };
}

export function futuresMarginRelease(
  input: FuturesMarginInput & {
    sequence?: number;
    releaseId?: string;
    fee?: Amount;
  },
): PostRequest {
  const fee = input.fee ?? 0n;
  if (typeof fee !== 'bigint' || fee < 0n) throw new InvalidEntryError('futures margin release fee must not be negative');
  if (fee === 0n) requirePositive('futures margin release amount', input.amount);
  else if (typeof input.amount !== 'bigint' || input.amount < 0n) {
    throw new InvalidEntryError('futures margin release amount must not be negative');
  }
  const pots = marginPots(input);
  return {
    idempotencyKey: `futures.margin.release:${input.positionId}:${input.releaseId ?? input.sequence ?? 0}`,
    module: 'trade',
    reason: 'futures.margin.release',
    meta: {
      positionId: input.positionId,
      ...(fee > 0n ? { fee: fee.toString() } : {}),
      ...(pots.subAccountId ? { subAccountId: pots.subAccountId } : {}),
    },
    entries: [
      credit(pots.collateral, input.amount + fee),
      ...(input.amount > 0n ? [debit(pots.available, input.amount)] : []),
      ...(fee > 0n ? [debit(houseFees('trade', input.assetId), fee)] : []),
    ],
  };
}

export interface FuturesLossInput {
  positionId: string;
  userId: string;
  assetId: string;
  fromMargin: Amount;
  fromInsurance: Amount;
  lossId: string;
  subAccountId?: string;
  drawSubAccountId?: string;
}

export function futuresRealizeLoss(input: FuturesLossInput): PostRequest {
  const named = namedSubAccount(input.subAccountId);
  const draw = namedSubAccount(input.drawSubAccountId);
  if (draw && draw !== named) {
    throw new InvalidEntryError('A futures loss cannot draw a sibling sub-account pot');
  }
  if (input.fromMargin < 0n || input.fromInsurance < 0n) {
    throw new InvalidEntryError('futures loss legs must be non-negative');
  }
  const total = input.fromMargin + input.fromInsurance;
  requirePositive('futures realized loss total', total);

  const collateral = named
    ? subAccountPositionCollateral(named, input.assetId, input.positionId)
    : positionCollateralAccount(input.userId, input.assetId, input.positionId);

  const entries: EntryInput[] = [];
  if (input.fromMargin > 0n) {
    entries.push(credit(collateral, input.fromMargin));
  }
  if (input.fromInsurance > 0n) {
    entries.push(credit(insuranceFund(input.assetId), input.fromInsurance));
  }
  entries.push(debit(futuresLossSink(input.assetId), total));

  return {
    idempotencyKey: `futures.loss:${input.lossId}`,
    module: 'trade',
    reason: 'futures.loss.realized',
    meta: {
      positionId: input.positionId,
      fromMargin: input.fromMargin.toString(),
      fromInsurance: input.fromInsurance.toString(),
      ...(named ? { subAccountId: named } : {}),
    },
    entries,
  };
}

export interface FuturesProfitInput {
  positionId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  profitId: string;
}

export function futuresRealizeProfit(input: FuturesProfitInput): PostRequest {
  requirePositive('futures realized profit', input.amount);
  return {
    idempotencyKey: `futures.profit:${input.profitId}`,
    module: 'trade',
    reason: 'futures.profit.realized',
    meta: {
      positionId: input.positionId,
      amount: input.amount.toString(),
    },
    entries: [credit(futuresLossSink(input.assetId), input.amount), debit(userAvailable(input.userId, input.assetId), input.amount)],
  };
}

export interface FuturesFundingInput {
  fundingId: string;
  payerUserId: string;
  payerPositionId: string;
  payeeUserId: string;
  payeePositionId: string;
  assetId: string;
  amount: Amount;
}

export function futuresFundingPay(input: FuturesFundingInput): PostRequest {
  requirePositive('futures funding amount', input.amount);
  return {
    idempotencyKey: `futures.funding:${input.fundingId}`,
    module: 'trade',
    reason: 'futures.funding.paid',
    meta: {
      fundingId: input.fundingId,
      payerPositionId: input.payerPositionId,
      payeePositionId: input.payeePositionId,
    },
    entries: [
      credit(positionCollateralAccount(input.payerUserId, input.assetId, input.payerPositionId), input.amount),
      debit(userAvailable(input.payeeUserId, input.assetId), input.amount),
    ],
  };
}

export function futuresInsuranceTopup(input: { topupId: string; assetId: string; amount: Amount }): PostRequest {
  requirePositive('insurance topup amount', input.amount);
  return {
    idempotencyKey: `futures.insurance.topup:${input.topupId}`,
    module: 'trade',
    reason: 'futures.insurance.topup',
    meta: { topupId: input.topupId },
    entries: [credit(houseFees('trade', input.assetId), input.amount), debit(insuranceFund(input.assetId), input.amount)],
  };
}

export interface EscrowInput {
  tradeId: string;
  sellerId: string;
  buyerId: string;
  assetId: string;
  amount: Amount;
}

export function escrowLock(input: EscrowInput): PostRequest {
  requirePositive('escrow amount', input.amount);
  return {
    idempotencyKey: `p2p.escrow.lock:${input.tradeId}`,
    module: 'p2p',
    reason: 'p2p.escrow.lock',
    meta: { tradeId: input.tradeId },
    entries: [
      credit(userAvailable(input.sellerId, input.assetId), input.amount),
      debit(tradeEscrowAccount(input.sellerId, input.assetId, input.tradeId), input.amount),
    ],
  };
}

export function escrowRelease(input: EscrowInput & { feeBps: number; ruling?: EscrowDisputeRuling }): PostRequest {
  requirePositive('escrow amount', input.amount);
  assertEscrowDisputeRuling(input.ruling, 'escrowRelease');
  const feeBps = input.feeBps;
  if (feeBps === undefined || feeBps === null) {
    throw new InvalidEntryError('escrow feeBps is required; pass 0 explicitly for a fee-free release');
  }
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 9_999) {
    throw new InvalidEntryError(`escrow feeBps must be an integer in 0..9999, got ${feeBps}`);
  }
  const fee = mulBps(input.amount, feeBps);
  const toBuyer = sub(input.amount, fee);
  if (toBuyer <= 0n) {
    throw new InvalidEntryError('Fee exceeds escrow value — check fee bps configuration');
  }

  const rulingMeta = disputeRulingMeta(input.ruling);
  return {
    idempotencyKey: `p2p.escrow.release:${input.tradeId}`,
    module: 'p2p',
    reason: 'p2p.escrow.release',
    meta: { tradeId: input.tradeId, feeBps, ...rulingMeta },
    entries: [
      credit(tradeEscrowAccount(input.sellerId, input.assetId, input.tradeId), input.amount),
      debit(userAvailable(input.buyerId, input.assetId), toBuyer),
      ...(fee > 0n ? [debit(houseFees('p2p', input.assetId), fee)] : []),
    ],
  };
}

export function escrowRefund(input: EscrowInput & { resolution?: string; ruling?: EscrowDisputeRuling }): PostRequest {
  requirePositive('escrow amount', input.amount);
  assertEscrowRefundResolution(input.resolution, 'escrowRefund');
  assertEscrowDisputeRuling(input.ruling, 'escrowRefund');
  const resolution = input.resolution ?? 'cancelled';
  const rulingMeta = disputeRulingMeta(input.ruling);
  return {
    idempotencyKey: `p2p.escrow.refund:${input.tradeId}`,
    module: 'p2p',
    reason: 'p2p.escrow.refund',
    meta: { tradeId: input.tradeId, resolution, ...rulingMeta },
    entries: [
      credit(tradeEscrowAccount(input.sellerId, input.assetId, input.tradeId), input.amount),
      debit(userAvailable(input.sellerId, input.assetId), input.amount),
    ],
  };
}

export interface PaymentCaptureInput {
  paymentId: string;
  merchantId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  railRef: string;
}

export function paymentCapture(input: PaymentCaptureInput): PostRequest {
  requirePositive('capture amount', input.amount);
  return {
    idempotencyKey: `payment.capture:${input.paymentId}`,
    module: 'pay',
    reason: 'payment.captured',
    meta: { paymentId: input.paymentId, merchantId: input.merchantId, rail: input.rail, railRef: input.railRef },
    entries: [
      credit(railBoundary(input.rail, input.assetId), input.amount),
      debit(merchantClearing(input.merchantId, input.assetId), input.amount),
    ],
  };
}

export interface MerchantSettlementInput {
  merchantId: string;
  merchantUserId: string;
  window: string;
  assetId: string;
  gross: Amount;
  fee: Amount;
}

export function merchantSettlement(input: MerchantSettlementInput): PostRequest {
  requirePositive('settlement gross', input.gross);
  if (input.fee < 0n) throw new InvalidEntryError('Settlement fee cannot be negative');

  const net = sub(input.gross, input.fee);
  requirePositive('settlement net', net);

  return {
    idempotencyKey: `settlement:${input.merchantId}:${input.window}:${input.assetId}`,
    module: 'pay',
    reason: 'pay.settled',
    meta: { merchantId: input.merchantId, window: input.window, assetId: input.assetId },
    entries: [
      credit(merchantClearing(input.merchantId, input.assetId), input.gross),
      debit(merchantProceeds(input.merchantId, input.assetId), net),
      ...(input.fee > 0n ? [debit(houseFees('pay', input.assetId), input.fee)] : []),
    ],
  };
}

export interface PaymentRefundInput {
  refundId: string;
  paymentId: string;
  merchantId: string;
  merchantUserId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  source: 'clearing' | 'settled';
  settledPot?: 'proceeds' | 'user';
}

function refundPot(input: PaymentRefundInput): AccountRef {
  if (input.source === 'clearing') return merchantClearing(input.merchantId, input.assetId);
  if (input.settledPot === 'user') return userAvailable(input.merchantUserId, input.assetId);
  return merchantProceeds(input.merchantId, input.assetId);
}

export function paymentRefund(input: PaymentRefundInput): PostRequest {
  requirePositive('refund amount', input.amount);

  const from = refundPot(input);

  return {
    idempotencyKey: `payment.refund:${input.paymentId}:${input.refundId}`,
    module: 'pay',
    reason: 'payment.refunded',
    meta: { paymentId: input.paymentId, refundId: input.refundId, source: input.source, rail: input.rail },
    entries: [credit(from, input.amount), debit(railBoundary(input.rail, input.assetId), input.amount)],
  };
}

export function paymentRefundReverse(input: PaymentRefundInput): PostRequest {
  requirePositive('refund reversal amount', input.amount);

  const to = refundPot(input);

  return {
    idempotencyKey: `payment.refund.reverse:${input.paymentId}:${input.refundId}`,
    module: 'pay',
    reason: 'payment.refund.reversed',
    meta: { paymentId: input.paymentId, refundId: input.refundId, source: input.source, rail: input.rail },
    entries: [credit(railBoundary(input.rail, input.assetId), input.amount), debit(to, input.amount)],
  };
}

export interface MerchantProceedsPayoutInput {
  merchantId: string;
  assetId: string;
  amount: Amount;
  rail: string;
  withdrawalId: string;
}

function merchantProceedsPayoutHold(input: MerchantProceedsPayoutInput): PostRequest {
  requirePositive('payout amount', input.amount);
  return {
    idempotencyKey: `pay.proceeds.payout.hold:${input.withdrawalId}`,
    module: 'pay',
    reason: 'pay.proceeds.payout.held',
    meta: { merchantId: input.merchantId, rail: input.rail, withdrawalId: input.withdrawalId },
    entries: [
      credit(merchantProceeds(input.merchantId, input.assetId), input.amount),
      debit(merchantProceedsPayoutHoldAccount(input.merchantId, input.assetId, input.withdrawalId), input.amount),
    ],
  };
}

export function merchantProceedsPayoutSettle(input: MerchantProceedsPayoutInput): PostRequest {
  requirePositive('payout amount', input.amount);
  return {
    idempotencyKey: `pay.proceeds.payout.settle:${input.withdrawalId}`,
    module: 'pay',
    reason: 'pay.proceeds.payout.settled',
    meta: { merchantId: input.merchantId, rail: input.rail, withdrawalId: input.withdrawalId },
    entries: [
      credit(merchantProceedsPayoutHoldAccount(input.merchantId, input.assetId, input.withdrawalId), input.amount),
      debit(railBoundary(input.rail, input.assetId), input.amount),
    ],
  };
}

export function merchantProceedsPayoutReverse(input: MerchantProceedsPayoutInput): PostRequest {
  requirePositive('payout reversal amount', input.amount);
  return {
    idempotencyKey: `pay.proceeds.payout.reverse:${input.withdrawalId}`,
    module: 'pay',
    reason: 'pay.proceeds.payout.reversed',
    meta: { merchantId: input.merchantId, rail: input.rail, withdrawalId: input.withdrawalId },
    entries: [
      credit(merchantProceedsPayoutHoldAccount(input.merchantId, input.assetId, input.withdrawalId), input.amount),
      debit(merchantProceeds(input.merchantId, input.assetId), input.amount),
    ],
  };
}

export interface StakeInput {
  stakeId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  tier: 'flex' | 'm3' | 'm12';
}

export function stake(input: StakeInput): PostRequest {
  requirePositive('stake amount', input.amount);
  return {
    idempotencyKey: `token.stake:${input.stakeId}`,
    module: 'token',
    reason: 'token.stake',
    meta: { stakeId: input.stakeId, tier: input.tier },
    entries: [
      credit(userAvailable(input.userId, input.assetId), input.amount),
      debit(tokenStakeAccount(input.userId, input.assetId, input.stakeId), input.amount),
    ],
  };
}

export function unstake(input: StakeInput): PostRequest {
  requirePositive('unstake amount', input.amount);
  return {
    idempotencyKey: `token.unstake:${input.stakeId}`,
    module: 'token',
    reason: 'token.unstake',
    meta: { stakeId: input.stakeId, tier: input.tier },
    entries: [
      credit(tokenStakeAccount(input.userId, input.assetId, input.stakeId), input.amount),
      debit(userAvailable(input.userId, input.assetId), input.amount),
    ],
  };
}

export interface MintInput {
  epoch: number;
  assetId: string;
  amount: Amount;
  destination: AccountRef;
}

export function mintEmission(input: MintInput): PostRequest {
  requirePositive('emission amount', input.amount);
  return {
    idempotencyKey: `token.emission:${input.assetId}:${input.epoch}`,
    module: 'token',
    reason: 'token.emission',
    meta: { epoch: input.epoch, assetId: input.assetId },
    entries: [credit(mintBoundary(input.assetId), input.amount), debit(input.destination, input.amount)],
  };
}

export interface BurnInput {
  runId: string;
  assetId: string;
  amount: Amount;
  from: AccountRef;
}

export function burn(input: BurnInput): PostRequest {
  requirePositive('burn amount', input.amount);
  return {
    idempotencyKey: `token.burn:${input.assetId}:${input.runId}`,
    module: 'token',
    reason: 'token.burn',
    meta: { runId: input.runId, assetId: input.assetId },
    entries: [credit(input.from, input.amount), debit(burnAccount(input.assetId), input.amount)],
  };
}

export type FeeChargeInput = {
  chargeId: string;
  userId: string;
  module: string;
  reason?: string;
} & (
  | { mode: 'asset'; assetId: string; amount: Amount }
  | {
      mode: 'token';
      tokenAssetId: string;
      grossTokenAmount: Amount;
      discountBps: number;
    }
);

export function feeCharge(input: FeeChargeInput): PostRequest {
  if (input.mode === 'asset') {
    requirePositive('fee amount', input.amount);
    return {
      idempotencyKey: `fee:${input.module}:${input.chargeId}`,
      module: input.module,
      reason: input.reason ?? 'fee.charged',
      meta: { mode: 'asset' },
      entries: [
        credit(userAvailable(input.userId, input.assetId), input.amount),
        debit(houseFees(input.module, input.assetId), input.amount),
      ],
    };
  }

  requirePositive('fee amount', input.grossTokenAmount);
  if (input.discountBps < 0 || input.discountBps >= 10_000) {
    throw new InvalidEntryError(`Fee discount must be between 0 and 9999 bps, got ${input.discountBps}`);
  }

  const discount = mulBps(input.grossTokenAmount, input.discountBps, 'ceil');
  const net = sub(input.grossTokenAmount, discount);
  requirePositive('discounted fee amount', net);
  parseAmount(net);

  return {
    idempotencyKey: `fee:${input.module}:${input.chargeId}`,
    module: input.module,
    reason: input.reason ?? 'fee.charged',
    meta: { mode: 'token', discountBps: input.discountBps, gross: input.grossTokenAmount.toString() },
    entries: [credit(userAvailable(input.userId, input.tokenAssetId), net), debit(houseFees(input.module, input.tokenAssetId), net)],
  };
}

export interface RewardPayInput {
  rewardId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  reason: string;
}

export interface FeeSweepInput {
  windowId: string;
  sourceModule: string;
  assetId: string;
  amount: Amount;
}

export function sweepFeesToRewards(input: FeeSweepInput): PostRequest {
  requirePositive('fee sweep amount', input.amount);
  return {
    idempotencyKey: `token.fee.sweep:${input.windowId}:${input.sourceModule}:${input.assetId}`,
    module: 'token',
    reason: 'token.fee.swept',
    meta: { windowId: input.windowId, sourceModule: input.sourceModule },
    entries: [credit(houseFees(input.sourceModule, input.assetId), input.amount), debit(rewardsEngine(input.assetId), input.amount)],
  };
}

export function rewardPay(input: RewardPayInput): PostRequest {
  requirePositive('reward amount', input.amount);
  return {
    idempotencyKey: `reward:${input.rewardId}`,
    module: 'token',
    reason: input.reason,
    meta: { rewardId: input.rewardId },
    entries: [credit(rewardsEngine(input.assetId), input.amount), debit(userAvailable(input.userId, input.assetId), input.amount)],
  };
}

export * from './bank.js';
export * from './loans.js';
export * from './chargeback.js';
export * from './order-hold-amend.js';
export * from './futures-order-margin.js';
export * from './pay-received-hold.js';
export * from './bank-transfer-reversal.js';
export * from './staff-hold.js';
export * from './campaign-lock.js';
export * from './reward-owed.js';
export * from './fee-share-owed.js';
export * from './charge.js';
export * from './academy-purchase.js';
export * from './partner-fee.js';
export * from './merchant-fee.js';
export * from './fee-giveback.js';
export * from './market-escrow.js';
export * from './buyback.js';
export {
  marketPurchase,
  marketListingFee,
  marketPremiumPlacement,
  type MarketPurchaseInput,
  type MarketListingFeeInput,
  type MarketPremiumPlacementInput,
} from './market.js';
export {
  fxConversion,
  fxConversionHold,
  fxConversionLateFill,
  fxConversionRelease,
  fxConversionReverse,
  type FxConversionHoldInput,
  type FxConversionInput,
  type FxConversionLateFillInput,
} from './conversion.js';

export const recipes = {
  deposit,
  depositReverse,
  marketMakerSeedFund,
  withdrawHold,
  withdrawSettle,
  withdrawReverse,
  withdrawReturned,
  tradeFill,
  tradeFillFeeCorrection,
  tradeFillMakerRebate,
  builderFeeEarn,
  builderFeeReceive,
  ownFundsMove,
  campaignBudgetFund,
  rewardOwe,
  rewardPayOut,
  rewardReclaim,
  feeShareBudgetFund,
  feeShareOwe,
  feeSharePayOut,
  chargeEarn,
  chargeCollect,
  academyPurchase,
  academyPurchaseRefund,
  partnerFeeEarn,
  partnerFeeSettle,
  merchantFeeEarn,
  feeGiveBackOwe,
  feeGiveBackPayOut,
  orderHold,
  orderHoldRelease,
  orderHoldAmend,
  marketMakerOrderHold,
  marketMakerOrderHoldRelease,
  marketMakerMakerFill,
  futuresMarginLock,
  futuresMarginAdd,
  futuresMarginRelease,
  futuresOrderMarginHold,
  futuresOrderMarginRelease,
  futuresOrderMarginApply,
  futuresRealizeLoss,
  futuresRealizeProfit,
  futuresFundingPay,
  futuresInsuranceTopup,
  escrowLock,
  escrowRelease,
  escrowRefund,
  paymentCapture,
  merchantSettlement,
  paymentRefund,
  paymentRefundReverse,
  merchantProceedsPayoutHold,
  merchantProceedsPayoutSettle,
  merchantProceedsPayoutReverse,
  chargebackOpen,
  chargebackShortfall,
  chargebackWon,
  chargebackShortfallRecovered,
  stake,
  unstake,
  mintEmission,
  burn,
  feeCharge,
  sweepFeesToRewards,
  rewardPay,
  loanCollateralLock,
  loanCollateralRelease,
  loanDraw,
  loanRepay,
  loanLiquidate,
  loanBadDebt,
  loanReserveFund,
  bankTransfer,
  earnDeposit,
  earnWithdraw,
  earnPoolFund,
  earnInterest,
  businessApprovalHold,
  businessApprovalRelease,
  businessApprovalSettle,
  businessPayroll,
  subAccountTransfer,
  payReceivedHold,
  payReceivedRelease,
  payReceivedReturn,
  bankTransferReversal,
  staffHoldPlace,
  staffHoldRelease,
  staffHoldConfirm,
  campaignRewardLock,
  campaignRewardUnlock,
  campaignRewardForfeit,
  marketPurchase,
  marketListingFee,
  marketPremiumPlacement,
  marketPurchaseHold,
  marketPurchaseRefund,
  marketPurchaseRelease,
  buybackOrderHold,
  buybackOrderHoldRelease,
  buybackTakerFill,
  fxConversion,
  fxConversionHold,
  fxConversionRelease,
  fxConversionReverse,
  fxConversionLateFill,
} as const;

export type RecipeName = keyof typeof recipes;
