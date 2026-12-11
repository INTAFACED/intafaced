import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, isValidOwnerId } from '../types.js';
import { houseFees } from '../accounts.js';
import { ownFundsPlaceAccount, type OwnFundsPlace } from './own-funds.js';

export const ACADEMY_PURCHASE_MODULE = 'academy';

const KEY_MAX = 200;
const COURSE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CHAIN_TX = /^0x[0-9a-f]{64}$/;

function requireCourse(course: unknown): string {
  if (typeof course !== 'string' || !COURSE_ID.test(course)) {
    throw new InvalidEntryError('course must be a lower-case course id: letters, digits and dashes, at most 64 characters');
  }
  return course;
}

function requireUser(userId: unknown): string {
  if (typeof userId !== 'string' || !isValidOwnerId('user', userId)) {
    throw new InvalidEntryError("userId must be the buyer's id as stored (a lowercase UUID)");
  }
  return userId;
}

function requireN(n: unknown): bigint {
  if (typeof n !== 'bigint' || n < 1n) throw new InvalidEntryError('n must be a whole number, at least one');
  return n;
}

function requireAsset(assetId: unknown): string {
  if (typeof assetId !== 'string' || !assetId.trim() || assetId.trim() !== assetId) {
    throw new InvalidEntryError('assetId is required, with no surrounding spaces');
  }
  return assetId;
}

function requireAmount(amount: unknown): Amount {
  if (typeof amount !== 'bigint' || amount <= 0n) throw new InvalidEntryError('an academy purchase amount must be above zero');
  return amount;
}

function requirePaymentId(paymentId: unknown): string {
  if (typeof paymentId !== 'string' || !CHAIN_TX.test(paymentId)) {
    throw new InvalidEntryError('paymentId must be the chain transaction hash: lowercase 0x and 64 hex characters');
  }
  return paymentId;
}

function requireKey(key: string): string {
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

export function academyPurchaseKey(course: string, userId: string, n: bigint): string {
  return `academy:purchase:${course}:${userId}:${n}`;
}

export function academyRefundKey(course: string, userId: string, n: bigint): string {
  return `academy:refund:${course}:${userId}:${n}`;
}

export interface AcademyPurchaseInput {
  readonly course: string;
  readonly userId: string;
  readonly n: bigint;
  readonly assetId: string;
  readonly amount: Amount;
  readonly to: OwnFundsPlace;
  readonly paymentId: string;
}

export function academyPurchase(input: AcademyPurchaseInput): PostRequest {
  const course = requireCourse(input.course);
  const userId = requireUser(input.userId);
  const n = requireN(input.n);
  const assetId = requireAsset(input.assetId);
  const amount = requireAmount(input.amount);
  const paymentId = requirePaymentId(input.paymentId);
  const place = ownFundsPlaceAccount(input.to, assetId);
  return {
    idempotencyKey: requireKey(academyPurchaseKey(course, userId, n)),
    module: ACADEMY_PURCHASE_MODULE,
    reason: 'academy.purchase.posted',
    meta: { course, userId, paymentId, to: place.ownerId },
    entries: [debit(houseFees(ACADEMY_PURCHASE_MODULE, assetId), amount), credit(place, amount)],
  };
}

export interface AcademyPurchaseRefundInput {
  readonly course: string;
  readonly userId: string;
  readonly n: bigint;
  readonly assetId: string;
  readonly amount: Amount;
  readonly from: OwnFundsPlace;
  readonly paymentId: string;
}

export function academyPurchaseRefund(input: AcademyPurchaseRefundInput): PostRequest {
  const course = requireCourse(input.course);
  const userId = requireUser(input.userId);
  const n = requireN(input.n);
  const assetId = requireAsset(input.assetId);
  const amount = requireAmount(input.amount);
  const paymentId = requirePaymentId(input.paymentId);
  const place = ownFundsPlaceAccount(input.from, assetId);
  return {
    idempotencyKey: requireKey(academyRefundKey(course, userId, n)),
    module: ACADEMY_PURCHASE_MODULE,
    reason: 'academy.purchase.refunded',
    meta: { course, userId, purchaseKey: academyPurchaseKey(course, userId, n), paymentId, from: place.ownerId },
    entries: [credit(houseFees(ACADEMY_PURCHASE_MODULE, assetId), amount), debit(place, amount)],
  };
}
