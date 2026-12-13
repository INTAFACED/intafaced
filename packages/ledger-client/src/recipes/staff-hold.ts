import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { moduleAccount, userAvailable, userHold } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

const SEQUENCE_PATTERN = /^[1-9][0-9]*$/;
const CONFIRM_ACCOUNT_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;

function requireText(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new InvalidEntryError(`${name} is required for a staff hold`);
  return value.trim();
}

function requireSequence(name: string, value: unknown): string {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !SEQUENCE_PATTERN.test(text)) {
    throw new InvalidEntryError(`${name} must be a positive integer from a stored sequence`);
  }
  return text;
}

function requirePositive(name: string, value: Amount): void {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

export function staffHoldAccount(userId: string, assetId: string, holdNo: string | number): AccountRef {
  return userHold(userId, assetId, `ops:hold:${requireSequence('holdNo', holdNo)}`);
}

export function staffHoldConfirmAccount(confirmAccount: string, assetId: string): AccountRef {
  if (typeof confirmAccount !== 'string' || !CONFIRM_ACCOUNT_PATTERN.test(confirmAccount)) {
    throw new InvalidEntryError('confirmAccount must be the owner-named slug (lowercase letters, digits and dashes)');
  }
  return moduleAccount('ops', `hold-confirm:${confirmAccount}`, assetId);
}

export interface StaffHoldInput {
  holdNo: string | number;
  userId: string;
  assetId: string;
  amount: Amount;
}

export type StaffHoldReleaseCause =
  { readonly kind: 'approval'; readonly approvalId: string } | { readonly kind: 'expiry'; readonly expiresAt: string };

export interface StaffHoldReleaseInput extends StaffHoldInput {
  releaseNo: string | number;
  cause: StaffHoldReleaseCause;
}

export interface StaffHoldConfirmInput extends StaffHoldInput {
  heldRemaining: Amount;
  attempt: string | number;
  approvalId: string;
  confirmAccount: string;
}

function pots(input: StaffHoldInput) {
  const holdNo = requireSequence('holdNo', input.holdNo);
  const userId = requireText('userId', input.userId);
  const assetId = requireText('assetId', input.assetId);
  return { holdNo, userId, assetId, hold: staffHoldAccount(userId, assetId, holdNo), available: userAvailable(userId, assetId) };
}

const EXPIRY_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

function releaseCause(
  cause: StaffHoldReleaseCause | undefined,
): { cause: 'approval'; approvalId: string } | { cause: 'expiry'; expiresAt: string } {
  if (cause?.kind === 'expiry') {
    if (typeof cause.expiresAt !== 'string' || !EXPIRY_PATTERN.test(cause.expiresAt)) {
      throw new InvalidEntryError('an expiry release carries the stored expiry instant (ISO 8601, UTC)');
    }
    return { cause: 'expiry', expiresAt: cause.expiresAt };
  }
  if (cause?.kind === 'approval') return { cause: 'approval', approvalId: requireText('approvalId', cause.approvalId) };
  throw new InvalidEntryError('a staff hold release names its cause: a second approver or the expiry worker');
}

export function staffHoldPlace(input: StaffHoldInput): PostRequest {
  requirePositive('staff hold amount', input.amount);
  const p = pots(input);
  return {
    idempotencyKey: `ops:hold:${p.holdNo}`,
    module: 'ops',
    reason: 'ops.hold.placed',
    meta: { holdNo: p.holdNo },
    entries: [credit(p.available, input.amount), debit(p.hold, input.amount)],
  };
}

export function staffHoldRelease(input: StaffHoldReleaseInput): PostRequest {
  requirePositive('staff hold release amount', input.amount);
  const p = pots(input);
  const releaseNo = requireSequence('releaseNo', input.releaseNo);
  return {
    idempotencyKey: `ops:hold-release:${p.holdNo}:${releaseNo}`,
    module: 'ops',
    reason: 'ops.hold.released',
    meta: { holdNo: p.holdNo, releaseNo, ...releaseCause(input.cause) },
    entries: [credit(p.hold, input.amount), debit(p.available, input.amount)],
  };
}

export class StaffHoldPartialConfirmError extends InvalidEntryError {
  constructor() {
    super('ops.hold_amount_exceeds_remaining: a staff hold confirm moves exactly what is still held');
    this.name = 'StaffHoldPartialConfirmError';
  }
}

export function staffHoldConfirm(input: StaffHoldConfirmInput): PostRequest {
  requirePositive('staff hold confirm amount', input.amount);
  requirePositive('held remaining', input.heldRemaining);
  if (input.amount !== input.heldRemaining) throw new StaffHoldPartialConfirmError();
  const p = pots(input);
  const attempt = requireSequence('attempt', input.attempt);
  const approvalId = requireText('approvalId', input.approvalId);
  const destination = staffHoldConfirmAccount(input.confirmAccount, p.assetId);
  return {
    idempotencyKey: `ops:hold-confirm:${p.holdNo}:${attempt}`,
    module: 'ops',
    reason: 'ops.hold.confirmed',
    meta: { holdNo: p.holdNo, attempt, approvalId, confirmAccount: input.confirmAccount },
    entries: [credit(p.hold, input.amount), debit(destination, input.amount)],
  };
}
