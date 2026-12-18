import { sum, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { houseFees, insuranceFund, loanCollateralAccount, loanReserve, userAvailable } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function requireNonNegative(name: string, value: Amount): void {
  if (value < 0n) throw new InvalidEntryError(`${name} cannot be negative`);
}

function requireSequence(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) throw new InvalidEntryError(`${name} must be a non-negative integer, got ${value}`);
}

function requireId(name: string, value: string): void {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidEntryError(`${name} must be a non-blank id`);
  }
}

export interface LoanCollateralInput {
  loanId: string;
  userId: string;
  collateralAssetId: string;
  amount: Amount;
  sequence: number;
}

export function loanCollateralLock(input: LoanCollateralInput): PostRequest {
  requireId('loanId', input.loanId);
  requireId('userId', input.userId);
  requireId('collateralAssetId', input.collateralAssetId);
  requirePositive('collateral amount', input.amount);
  requireSequence('collateral lock sequence', input.sequence);
  return {
    idempotencyKey: `bank.loan.collateral.lock:${input.loanId}:${input.sequence}`,
    module: 'bank',
    reason: 'loan.collateral.locked',
    meta: { loanId: input.loanId, sequence: input.sequence },
    entries: [
      credit(userAvailable(input.userId, input.collateralAssetId), input.amount),
      debit(loanCollateralAccount(input.userId, input.collateralAssetId, input.loanId), input.amount),
    ],
  };
}

export function loanCollateralRelease(input: LoanCollateralInput): PostRequest {
  requireId('loanId', input.loanId);
  requireId('userId', input.userId);
  requireId('collateralAssetId', input.collateralAssetId);
  requirePositive('collateral release amount', input.amount);
  requireSequence('collateral release sequence', input.sequence);
  return {
    idempotencyKey: `bank.loan.collateral.release:${input.loanId}:${input.sequence}`,
    module: 'bank',
    reason: 'loan.collateral.released',
    meta: { loanId: input.loanId, sequence: input.sequence },
    entries: [
      credit(loanCollateralAccount(input.userId, input.collateralAssetId, input.loanId), input.amount),
      debit(userAvailable(input.userId, input.collateralAssetId), input.amount),
    ],
  };
}

export interface LoanDrawInput {
  loanId: string;
  userId: string;
  debtAssetId: string;
  principal: Amount;
}

export function loanDraw(input: LoanDrawInput): PostRequest {
  requireId('loanId', input.loanId);
  requireId('userId', input.userId);
  requireId('debtAssetId', input.debtAssetId);
  requirePositive('loan principal', input.principal);
  return {
    idempotencyKey: `bank.loan.draw:${input.loanId}`,
    module: 'bank',
    reason: 'loan.drawn',
    meta: { loanId: input.loanId },
    entries: [
      credit(loanReserve(input.debtAssetId), input.principal),
      debit(userAvailable(input.userId, input.debtAssetId), input.principal),
    ],
  };
}

export interface LoanRepayInput extends LoanDrawInput {
  principal: Amount;
  interest: Amount;
  sequence: number;
}

export function loanRepay(input: LoanRepayInput): PostRequest {
  requireId('loanId', input.loanId);
  requireId('userId', input.userId);
  requireId('debtAssetId', input.debtAssetId);
  requireNonNegative('repaid principal', input.principal);
  requireNonNegative('repaid interest', input.interest);
  requireSequence('repayment sequence', input.sequence);

  const total = input.principal + input.interest;
  requirePositive('total repayment', total);

  return {
    idempotencyKey: `bank.loan.repay:${input.loanId}:${input.sequence}`,
    module: 'bank',
    reason: 'loan.repaid',
    meta: { loanId: input.loanId, sequence: input.sequence, principal: input.principal.toString(), interest: input.interest.toString() },
    entries: [
      credit(userAvailable(input.userId, input.debtAssetId), total),
      ...(input.principal > 0n ? [debit(loanReserve(input.debtAssetId), input.principal)] : []),
      ...(input.interest > 0n ? [debit(houseFees('bank', input.debtAssetId), input.interest)] : []),
    ],
  };
}

export interface LoanLiquidationInput {
  loanId: string;
  userId: string;
  tranche: number;
  collateralAssetId: string;
  collateralSold: Amount;
  debtAssetId: string;
  proceeds: Amount;
  principalRepaid: Amount;
  interestRepaid: Amount;
  penalty: Amount;
  surplusToBorrower: Amount;
  buyer: {
    collateralTo: AccountRef;
    proceedsFrom: AccountRef;
  };
  markPrice: Amount;
}

export function loanLiquidate(input: LoanLiquidationInput): PostRequest {
  requireId('loanId', input.loanId);
  requireId('userId', input.userId);
  requireId('collateralAssetId', input.collateralAssetId);
  requireId('debtAssetId', input.debtAssetId);
  requireSequence('liquidation tranche', input.tranche);
  requirePositive('collateral sold', input.collateralSold);
  requirePositive('liquidation proceeds', input.proceeds);
  requirePositive('mark price', input.markPrice);
  requireNonNegative('principal repaid', input.principalRepaid);
  requireNonNegative('interest repaid', input.interestRepaid);
  requireNonNegative('liquidation penalty', input.penalty);
  requireNonNegative('surplus to borrower', input.surplusToBorrower);

  if (input.collateralAssetId === input.debtAssetId) {
    throw new InvalidEntryError(
      `A liquidation sells collateral for the debt asset; both are ${input.debtAssetId}. ` +
        `Settle a same-asset loan with loanRepay against released collateral instead.`,
    );
  }

  const allocated = sum([input.principalRepaid, input.interestRepaid, input.penalty, input.surplusToBorrower]);
  if (allocated !== input.proceeds) {
    throw new InvalidEntryError(
      `Liquidation proceeds must be fully allocated: principal + interest + penalty + surplus = ${allocated}, ` +
        `proceeds = ${input.proceeds}. Every unit realised belongs to someone — an unallocated remainder is ` +
        `value the borrower paid for that nobody has claimed.`,
    );
  }

  if (input.buyer.collateralTo.assetId !== input.collateralAssetId) {
    throw new InvalidEntryError(
      `Buyer's collateral account is in ${input.buyer.collateralTo.assetId}, expected ${input.collateralAssetId}`,
    );
  }
  if (input.buyer.proceedsFrom.assetId !== input.debtAssetId) {
    throw new InvalidEntryError(`Buyer's payment account is in ${input.buyer.proceedsFrom.assetId}, expected ${input.debtAssetId}`);
  }

  const house = input.interestRepaid + input.penalty;

  return {
    idempotencyKey: `bank.loan.liquidate:${input.loanId}:${input.tranche}`,
    module: 'bank',
    reason: 'loan.liquidated',
    meta: {
      loanId: input.loanId,
      tranche: input.tranche,
      markPrice: input.markPrice.toString(),
      collateralSold: input.collateralSold.toString(),
      proceeds: input.proceeds.toString(),
    },
    entries: [
      credit(loanCollateralAccount(input.userId, input.collateralAssetId, input.loanId), input.collateralSold),
      debit(input.buyer.collateralTo, input.collateralSold),

      credit(input.buyer.proceedsFrom, input.proceeds),
      ...(input.principalRepaid > 0n ? [debit(loanReserve(input.debtAssetId), input.principalRepaid)] : []),
      ...(house > 0n ? [debit(houseFees('bank', input.debtAssetId), house)] : []),
      ...(input.surplusToBorrower > 0n ? [debit(userAvailable(input.userId, input.debtAssetId), input.surplusToBorrower)] : []),
    ],
  };
}

export interface LoanBadDebtInput {
  loanId: string;
  debtAssetId: string;
  shortfall: Amount;
}

export function loanBadDebt(input: LoanBadDebtInput): PostRequest {
  requireId('loanId', input.loanId);
  requireId('debtAssetId', input.debtAssetId);
  requirePositive('bad debt shortfall', input.shortfall);
  return {
    idempotencyKey: `bank.loan.baddebt:${input.loanId}`,
    module: 'bank',
    reason: 'loan.bad_debt.covered',
    meta: { loanId: input.loanId },
    entries: [credit(insuranceFund(input.debtAssetId), input.shortfall), debit(loanReserve(input.debtAssetId), input.shortfall)],
  };
}

export interface LoanReserveFundInput {
  fundingId: string;
  debtAssetId: string;
  amount: Amount;
  from?: AccountRef;
}

export function loanReserveFund(input: LoanReserveFundInput): PostRequest {
  requireId('fundingId', input.fundingId);
  requireId('debtAssetId', input.debtAssetId);
  requirePositive('reserve funding amount', input.amount);
  if (input.from !== undefined && input.from.assetId !== input.debtAssetId) {
    throw new InvalidEntryError(
      `A transfer cannot change asset (${input.from.assetId} → ${input.debtAssetId}); route it through a conversion instead`,
    );
  }
  return {
    idempotencyKey: `bank.loan.reserve.fund:${input.debtAssetId}:${input.fundingId}`,
    module: 'bank',
    reason: 'loan.reserve.funded',
    meta: { fundingId: input.fundingId },
    entries: [
      credit(input.from ?? houseFees('bank', input.debtAssetId), input.amount),
      debit(loanReserve(input.debtAssetId), input.amount),
    ],
  };
}
