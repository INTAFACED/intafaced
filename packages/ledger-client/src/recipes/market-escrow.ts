import { add, mulBps, sub, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { houseFees, userAvailable, userEscrow } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requireText(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidEntryError(`${name} is required for a held market purchase`);
  }
  return value.trim();
}

function requirePositive(name: string, value: Amount): void {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

export function marketPurchaseEscrowAccount(buyerId: string, assetId: string, purchaseId: string): AccountRef {
  return userEscrow(
    requireText('buyerId', buyerId),
    requireText('assetId', assetId),
    `market:purchase:${requireText('purchaseId', purchaseId)}`,
  );
}

export class MarketReleaseRemainderError extends InvalidEntryError {
  constructor() {
    super('market.release_remainder: a held purchase is released for exactly what is left (held minus refunded)');
    this.name = 'MarketReleaseRemainderError';
  }
}

export interface MarketPurchaseHeldInput {
  purchaseId: string;
  listingId: string;
  buyerId: string;
  assetId: string;
  amount: Amount;
}

export interface MarketPurchaseRefundInput extends MarketPurchaseHeldInput {
  refundNo: number;
}

export interface MarketPurchaseReleaseInput extends MarketPurchaseHeldInput {
  heldAmount: Amount;
  refundedAmount: Amount;
  vendorUserId: string;
  commissionBps: number;
}

function pot(input: MarketPurchaseHeldInput) {
  const purchaseId = requireText('purchaseId', input.purchaseId);
  const listingId = requireText('listingId', input.listingId);
  const buyerId = requireText('buyerId', input.buyerId);
  const assetId = requireText('assetId', input.assetId);
  return {
    purchaseId,
    listingId,
    buyerId,
    assetId,
    escrow: userEscrow(buyerId, assetId, `market:purchase:${purchaseId}`),
    available: userAvailable(buyerId, assetId),
  };
}

export function marketPurchaseHold(input: MarketPurchaseHeldInput): PostRequest {
  requirePositive('held purchase amount', input.amount);
  const p = pot(input);
  return {
    idempotencyKey: `market:hold:${p.purchaseId}`,
    module: 'market',
    reason: 'market.purchase.held',
    meta: { purchaseId: p.purchaseId, listingId: p.listingId },
    entries: [credit(p.available, input.amount), debit(p.escrow, input.amount)],
  };
}

export function marketPurchaseRefund(input: MarketPurchaseRefundInput): PostRequest {
  requirePositive('refund amount', input.amount);
  if (!Number.isSafeInteger(input.refundNo) || input.refundNo < 1) {
    throw new InvalidEntryError(`market refundNo must be a whole number from 1, got ${input.refundNo}`);
  }
  const p = pot(input);
  return {
    idempotencyKey: `market:refund:${p.purchaseId}:${input.refundNo}`,
    module: 'market',
    reason: 'market.purchase.refunded',
    meta: { purchaseId: p.purchaseId, listingId: p.listingId, refundNo: input.refundNo },
    entries: [credit(p.escrow, input.amount), debit(p.available, input.amount)],
  };
}

export function marketPurchaseRelease(input: MarketPurchaseReleaseInput): PostRequest {
  requirePositive('release amount', input.amount);
  if (!Number.isInteger(input.commissionBps) || input.commissionBps < 0 || input.commissionBps > 9_999) {
    throw new InvalidEntryError(`market commissionBps must be an integer in 0..9999, got ${input.commissionBps}`);
  }
  requirePositive('held amount', input.heldAmount);
  if (typeof input.refundedAmount !== 'bigint' || input.refundedAmount < 0n) {
    throw new InvalidEntryError('refunded amount must be zero or more');
  }
  if (add(input.amount, input.refundedAmount) !== input.heldAmount) throw new MarketReleaseRemainderError();
  const p = pot(input);
  const vendorUserId = requireText('vendorUserId', input.vendorUserId);
  if (vendorUserId === p.buyerId) throw new InvalidEntryError('buyer and vendor must be different users');
  const commission = mulBps(input.amount, input.commissionBps, 'floor');
  const vendorNet = sub(input.amount, commission);
  return {
    idempotencyKey: `market:release:${p.purchaseId}`,
    module: 'market',
    reason: 'market.purchase.released',
    meta: {
      purchaseId: p.purchaseId,
      listingId: p.listingId,
      commissionBps: input.commissionBps,
      commission: commission.toString(),
      vendorNet: vendorNet.toString(),
    },
    entries: [
      credit(p.escrow, input.amount),
      debit(userAvailable(vendorUserId, p.assetId), vendorNet),
      ...(commission > 0n ? [debit(houseFees('market', p.assetId), commission)] : []),
    ],
  };
}
