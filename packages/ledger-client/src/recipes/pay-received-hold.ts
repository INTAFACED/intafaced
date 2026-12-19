import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { userAvailable, userHold } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requireText(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidEntryError(`${name} is required for a hold on received funds`);
  }
  return value.trim();
}

function requirePositive(name: string, value: Amount): void {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

export function payReceivedHoldAccount(userId: string, assetId: string, holdId: string): AccountRef {
  return userHold(userId, assetId, `pay:recv:${holdId}`);
}

export interface PayReceivedHoldInput {
  holdId: string;
  userId: string;
  assetId: string;
  amount: Amount;
}

export class PayReceivedPartialError extends InvalidEntryError {
  constructor(action: 'release' | 'return') {
    super(`pay.recv.partial_${action}: a hold on received funds is released or returned whole, never in part`);
    this.name = 'PayReceivedPartialError';
  }
}

export interface PayReceivedOutcomeInput extends PayReceivedHoldInput {
  heldAmount: Amount;
}

function requireWhole(action: 'release' | 'return', input: PayReceivedOutcomeInput): void {
  requirePositive(`received-funds ${action} amount`, input.amount);
  requirePositive('held amount', input.heldAmount);
  if (input.amount !== input.heldAmount) throw new PayReceivedPartialError(action);
}

export interface PayReceivedReturnInput extends PayReceivedOutcomeInput {
  payerUserId: string;
}

function pots(input: PayReceivedHoldInput) {
  const holdId = requireText('holdId', input.holdId);
  const userId = requireText('userId', input.userId);
  const assetId = requireText('assetId', input.assetId);
  return { holdId, userId, assetId, hold: payReceivedHoldAccount(userId, assetId, holdId), available: userAvailable(userId, assetId) };
}

export function payReceivedHold(input: PayReceivedHoldInput): PostRequest {
  requirePositive('received-funds hold amount', input.amount);
  const p = pots(input);
  return {
    idempotencyKey: `pay.recv.hold:${p.holdId}`,
    module: 'bank',
    reason: 'pay.recv.held',
    meta: { holdId: p.holdId },
    entries: [credit(p.available, input.amount), debit(p.hold, input.amount)],
  };
}

export function payReceivedRelease(input: PayReceivedOutcomeInput): PostRequest {
  requireWhole('release', input);
  const p = pots(input);
  return {
    idempotencyKey: `pay.recv.release:${p.holdId}`,
    module: 'bank',
    reason: 'pay.recv.released',
    meta: { holdId: p.holdId },
    entries: [credit(p.hold, input.amount), debit(p.available, input.amount)],
  };
}

export function payReceivedReturn(input: PayReceivedReturnInput): PostRequest {
  requireWhole('return', input);
  const p = pots(input);
  const payerUserId = requireText('payerUserId', input.payerUserId);
  if (payerUserId === p.userId) {
    throw new InvalidEntryError('A return goes to the payer; the recipient is released, not returned to');
  }
  return {
    idempotencyKey: `pay.recv.return:${p.holdId}`,
    module: 'bank',
    reason: 'pay.recv.returned',
    meta: { holdId: p.holdId, payerUserId },
    entries: [credit(p.hold, input.amount), debit(userAvailable(payerUserId, p.assetId), input.amount)],
  };
}
