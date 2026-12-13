import { sum, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { accountKey } from '../client.js';
import { earnPoolReserve, earnStakeAccount, houseFees, subAccountHold, userAvailable, userHold } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

export interface BankTransferInput {
  transferId: string;
  occurrence: number;
  from: AccountRef;
  to: AccountRef;
  amount: Amount;
  kind: 'manual' | 'scheduled';
  keySpace?: BankTransferKeySpace;
}

export const BANK_TRANSFER_KEY_SPACES = ['own', 'p2p', 'sched', 'rail', 'recovery'] as const;
export type BankTransferKeySpace = (typeof BANK_TRANSFER_KEY_SPACES)[number];

const KEY_SPACE_KIND: Readonly<Record<BankTransferKeySpace, BankTransferInput['kind']>> = {
  own: 'manual',
  p2p: 'manual',
  sched: 'scheduled',
  rail: 'manual',
  recovery: 'manual',
};

export function recoverySweepTransferId(claimId: string, account: AccountRef): string {
  if (typeof claimId !== 'string' || claimId.trim() === '') throw new InvalidEntryError('A recovery sweep needs its claim id');
  return `${claimId.trim()}:${accountKey(account)}`;
}

function requireOccurrence(occurrence: number): void {
  if (!Number.isInteger(occurrence) || occurrence < 0) {
    throw new InvalidEntryError(`Occurrence must be a non-negative integer, got ${occurrence}`);
  }
}

export function bankTransferKey(space: BankTransferKeySpace, transferId: string, occurrence: number): string {
  if (!BANK_TRANSFER_KEY_SPACES.includes(space)) throw new InvalidEntryError(`Unknown bank transfer key space ${String(space)}`);
  if (transferId.trim() === '') throw new InvalidEntryError('A bank transfer needs a transfer id');
  requireOccurrence(occurrence);
  return `bank.transfer.${space}:${transferId}:${occurrence}`;
}

export function legacyBankTransferKey(transferId: string, occurrence: number): string {
  return `bank.transfer:${transferId}:${occurrence}`;
}

export function bankTransfer(input: BankTransferInput): PostRequest {
  requirePositive('transfer amount', input.amount);

  if (input.from.assetId !== input.to.assetId) {
    throw new InvalidEntryError(
      `A transfer cannot change asset (${input.from.assetId} → ${input.to.assetId}); route it through a conversion instead`,
    );
  }
  if (accountKey(input.from) === accountKey(input.to)) {
    throw new InvalidEntryError('A transfer must have two different accounts');
  }
  if (input.from.kind !== 'available' || input.to.kind !== 'available') {
    throw new InvalidEntryError('Transfers move between available accounts only — locks have their own recipes');
  }
  requireOccurrence(input.occurrence);
  if (input.keySpace !== undefined && KEY_SPACE_KIND[input.keySpace] !== input.kind) {
    throw new InvalidEntryError(`Key space ${input.keySpace} does not go with a ${input.kind} transfer`);
  }

  return {
    idempotencyKey:
      input.keySpace === undefined
        ? legacyBankTransferKey(input.transferId, input.occurrence)
        : bankTransferKey(input.keySpace, input.transferId, input.occurrence),
    module: 'bank',
    reason: input.kind === 'scheduled' ? 'bank.transfer.scheduled' : 'bank.transfer.manual',
    meta: {
      transferId: input.transferId,
      occurrence: input.occurrence,
      ...(input.keySpace === 'recovery' ? { keySpace: input.keySpace } : {}),
    },
    entries: [credit(input.from, input.amount), debit(input.to, input.amount)],
  };
}

export interface EarnPositionInput {
  positionId: string;
  poolId: string;
  userId: string;
  assetId: string;
  amount: Amount;
}

export function earnDeposit(input: EarnPositionInput): PostRequest {
  requirePositive('earn deposit amount', input.amount);
  return {
    idempotencyKey: `bank.earn.deposit:${input.positionId}`,
    module: 'bank',
    reason: 'bank.earn.deposited',
    meta: { positionId: input.positionId, poolId: input.poolId },
    entries: [
      credit(userAvailable(input.userId, input.assetId), input.amount),
      debit(earnStakeAccount(input.userId, input.assetId, input.positionId), input.amount),
    ],
  };
}

export function earnWithdraw(input: EarnPositionInput): PostRequest {
  requirePositive('earn withdrawal amount', input.amount);
  return {
    idempotencyKey: `bank.earn.withdraw:${input.positionId}`,
    module: 'bank',
    reason: 'bank.earn.withdrawn',
    meta: { positionId: input.positionId, poolId: input.poolId },
    entries: [
      credit(earnStakeAccount(input.userId, input.assetId, input.positionId), input.amount),
      debit(userAvailable(input.userId, input.assetId), input.amount),
    ],
  };
}

export interface EarnPoolFundInput {
  poolId: string;
  fundingId: string;
  assetId: string;
  amount: Amount;
  from?: AccountRef;
}

export function earnPoolFund(input: EarnPoolFundInput): PostRequest {
  requirePositive('pool funding amount', input.amount);
  if (input.from !== undefined && input.from.assetId !== input.assetId) {
    throw new InvalidEntryError(
      `A transfer cannot change asset (${input.from.assetId} → ${input.assetId}); route it through a conversion instead`,
    );
  }
  return {
    idempotencyKey: `bank.earn.fund:${input.poolId}:${input.fundingId}`,
    module: 'bank',
    reason: 'bank.earn.pool.funded',
    meta: { poolId: input.poolId, fundingId: input.fundingId },
    entries: [
      credit(input.from ?? houseFees('bank', input.assetId), input.amount),
      debit(earnPoolReserve(input.poolId, input.assetId), input.amount),
    ],
  };
}

export interface EarnInterestInput {
  poolId: string;
  date: string;
  assetId: string;
  payouts: ReadonlyArray<{ userId: string; amount: Amount }>;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function gregorianLeapYear(year: number): boolean {
  return year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
}

function writtenCalendarIndex(date: string, start: number, end: number): number {
  let index = 0;
  for (let i = start; i < end; i += 1) {
    index = index * 10 + (date.charCodeAt(i) - 48);
  }
  return index;
}

function accrualCalendarDay(date: string): boolean {
  if (!ISO_DATE.test(date)) return false;
  const year = writtenCalendarIndex(date, 0, 4);
  const month = writtenCalendarIndex(date, 5, 7);
  const day = writtenCalendarIndex(date, 8, 10);
  if (day < 1) return false;
  const length = daysInGregorianMonth(year, month);
  return length !== undefined && day <= length;
}

function daysInGregorianMonth(year: number, month: number): number | undefined {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return gregorianLeapYear(year) ? 29 : 28;
    default:
      return undefined;
  }
}

export function earnInterest(input: EarnInterestInput): PostRequest {
  if (!accrualCalendarDay(input.date)) {
    throw new InvalidEntryError(`Accrual date must be YYYY-MM-DD, got "${input.date}"`);
  }
  if (input.payouts.length === 0) {
    throw new InvalidEntryError('An interest accrual with no recipients is not a transaction');
  }
  for (const payout of input.payouts) requirePositive(`interest for ${payout.userId}`, payout.amount);

  const total = sum(input.payouts.map((p) => p.amount));

  return {
    idempotencyKey: `bank.interest:${input.poolId}:${input.date}`,
    module: 'bank',
    reason: 'bank.earn.interest',
    meta: { poolId: input.poolId, date: input.date, recipients: input.payouts.length },
    entries: [
      credit(earnPoolReserve(input.poolId, input.assetId), total),
      ...input.payouts.map((p) => debit(userAvailable(p.userId, input.assetId), p.amount)),
    ],
  };
}

function businessApprovalHoldFor(from: AccountRef, approvalId: string): AccountRef {
  const purpose = `business-approval:${approvalId}`;
  if (from.kind !== 'available') {
    throw new InvalidEntryError('Business approval hold requires an available source pot');
  }
  if (from.ownerType === 'user') return userHold(from.ownerId, from.assetId, purpose);
  if (from.ownerType === 'subaccount') return subAccountHold(from.ownerId, from.assetId, purpose);
  throw new InvalidEntryError(`Business approval hold unsupported ownerType ${from.ownerType}`);
}

export interface BusinessApprovalHoldInput {
  approvalId: string;
  from: AccountRef;
  amount: Amount;
}

export function businessApprovalHold(input: BusinessApprovalHoldInput): PostRequest {
  requirePositive('business approval hold amount', input.amount);
  const hold = businessApprovalHoldFor(input.from, input.approvalId);
  if (input.from.assetId !== hold.assetId) {
    throw new InvalidEntryError('Business approval hold cannot change asset');
  }
  return {
    idempotencyKey: `bank.business.hold:${input.approvalId}`,
    module: 'bank',
    reason: 'bank.business.approval.held',
    meta: { approvalId: input.approvalId },
    entries: [credit(input.from, input.amount), debit(hold, input.amount)],
  };
}

export function businessApprovalRelease(input: BusinessApprovalHoldInput): PostRequest {
  requirePositive('business approval release amount', input.amount);
  const hold = businessApprovalHoldFor(input.from, input.approvalId);
  return {
    idempotencyKey: `bank.business.release:${input.approvalId}`,
    module: 'bank',
    reason: 'bank.business.approval.released',
    meta: { approvalId: input.approvalId },
    entries: [credit(hold, input.amount), debit(input.from, input.amount)],
  };
}

export interface BusinessApprovalSettleInput {
  approvalId: string;
  from: AccountRef;
  to: AccountRef;
  amount: Amount;
}

export function businessApprovalSettle(input: BusinessApprovalSettleInput): PostRequest {
  requirePositive('business approval settle amount', input.amount);
  if (input.to.kind !== 'available') {
    throw new InvalidEntryError('Business approval settle destination must be available');
  }
  if (input.from.assetId !== input.to.assetId) {
    throw new InvalidEntryError(`Business approval settle cannot change asset (${input.from.assetId} → ${input.to.assetId})`);
  }
  const hold = businessApprovalHoldFor(input.from, input.approvalId);
  return {
    idempotencyKey: `bank.business.settle:${input.approvalId}`,
    module: 'bank',
    reason: 'bank.business.approval.settled',
    meta: { approvalId: input.approvalId },
    entries: [credit(hold, input.amount), debit(input.to, input.amount)],
  };
}

export interface BusinessPayrollRecipient {
  to: AccountRef;
  amount: Amount;
}

export interface BusinessPayrollInput {
  payrollId: string;
  from: AccountRef;
  recipients: ReadonlyArray<BusinessPayrollRecipient>;
}

export function businessPayroll(input: BusinessPayrollInput): PostRequest {
  if (input.recipients.length === 0) {
    throw new InvalidEntryError('A payroll with no recipients is not a transaction');
  }
  if (input.from.kind !== 'available') {
    throw new InvalidEntryError('Payroll source must be an available account');
  }

  const seen = new Set<string>();
  seen.add(accountKey(input.from));
  for (const line of input.recipients) {
    requirePositive(`payroll for ${accountKey(line.to)}`, line.amount);
    if (line.to.kind !== 'available') {
      throw new InvalidEntryError('Payroll destinations must be available accounts — locks have their own recipes');
    }
    if (line.to.assetId !== input.from.assetId) {
      throw new InvalidEntryError(`Payroll cannot change asset (${input.from.assetId} → ${line.to.assetId}); rates are not invented here`);
    }
    const key = accountKey(line.to);
    if (seen.has(key)) {
      throw new InvalidEntryError('Payroll cannot pay the same account twice, or pay the source');
    }
    seen.add(key);
  }

  const total = sum(input.recipients.map((line) => line.amount));
  return {
    idempotencyKey: `bank.business.payroll:${input.payrollId}`,
    module: 'bank',
    reason: 'bank.business.payroll.settled',
    meta: { payrollId: input.payrollId, recipients: input.recipients.length },
    entries: [credit(input.from, total), ...input.recipients.map((line) => debit(line.to, line.amount))],
  };
}
