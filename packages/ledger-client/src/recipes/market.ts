import { mulBps, sub, type Amount } from '../money.js';
import type { EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { houseFees, userAvailable } from '../accounts.js';

const debit = (account: ReturnType<typeof userAvailable>, amount: Amount): EntryInput => ({
  account,
  direction: 'debit',
  amount,
});
const credit = (account: ReturnType<typeof userAvailable>, amount: Amount): EntryInput => ({
  account,
  direction: 'credit',
  amount,
});

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function requireId(name: string, value: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new InvalidEntryError(`${name} is required for market recipe idempotency`);
  return trimmed;
}

export interface MarketPurchaseInput {
  purchaseId: string;
  listingId: string;
  buyerId: string;
  vendorUserId: string;
  assetId: string;
  price: Amount;
  commissionBps: number;
}

export function marketPurchase(input: MarketPurchaseInput): PostRequest {
  requirePositive('purchase price', input.price);
  if (!Number.isInteger(input.commissionBps) || input.commissionBps < 0 || input.commissionBps > 9_999) {
    throw new InvalidEntryError(`market commissionBps must be an integer in 0..9999, got ${input.commissionBps}`);
  }
  requireId('purchaseId', input.purchaseId);
  const buyerId = requireId('buyerId', input.buyerId);
  const vendorUserId = requireId('vendorUserId', input.vendorUserId);
  const assetId = requireId('assetId', input.assetId);
  const listingId = requireId('listingId', input.listingId);
  if (buyerId === vendorUserId) {
    throw new InvalidEntryError('buyer and vendor must be different users');
  }

  const commission = mulBps(input.price, input.commissionBps, 'floor');
  const vendorNet = sub(input.price, commission);
  if (vendorNet <= 0n) {
    throw new InvalidEntryError('Commission leaves the vendor with nothing — check commission bps');
  }

  const entries: EntryInput[] = [
    credit(userAvailable(buyerId, assetId), input.price),
    debit(userAvailable(vendorUserId, assetId), vendorNet),
    ...(commission > 0n ? [debit(houseFees('market', assetId), commission)] : []),
  ];

  return {
    idempotencyKey: `market.purchase:${input.purchaseId.trim()}`,
    module: 'market',
    reason: 'market.purchase',
    meta: {
      purchaseId: input.purchaseId.trim(),
      listingId,
      commissionBps: input.commissionBps,
      commission: commission.toString(),
      vendorNet: vendorNet.toString(),
    },
    entries,
  };
}

export interface MarketListingFeeInput {
  listingId: string;
  vendorUserId: string;
  assetId: string;
  amount: Amount;
}

export function marketListingFee(input: MarketListingFeeInput): PostRequest {
  const listingId = requireId('listingId', input.listingId);
  requireId('vendorUserId', input.vendorUserId);
  requireId('assetId', input.assetId);
  requirePositive('listing fee', input.amount);

  return {
    idempotencyKey: `market.listing_fee:${listingId}`,
    module: 'market',
    reason: 'market.listing_fee',
    meta: {
      listingId,
      vendorUserId: input.vendorUserId,
      amount: input.amount.toString(),
      socket: '§13',
    },
    entries: [
      credit(userAvailable(input.vendorUserId, input.assetId), input.amount),
      debit(houseFees('market', input.assetId), input.amount),
    ],
  };
}

export interface MarketPremiumPlacementInput {
  placementId: string;
  listingId: string;
  vendorUserId: string;
  assetId: string;
  amount: Amount;
}

export function marketPremiumPlacement(input: MarketPremiumPlacementInput): PostRequest {
  const placementId = requireId('placementId', input.placementId);
  requireId('listingId', input.listingId);
  requireId('vendorUserId', input.vendorUserId);
  requireId('assetId', input.assetId);
  requirePositive('premium placement fee', input.amount);

  return {
    idempotencyKey: `market.premium_placement:${placementId}`,
    module: 'market',
    reason: 'market.premium_placement',
    meta: {
      placementId,
      listingId: input.listingId,
      vendorUserId: input.vendorUserId,
      amount: input.amount.toString(),
      socket: '§13',
    },
    entries: [
      credit(userAvailable(input.vendorUserId, input.assetId), input.amount),
      debit(houseFees('market', input.assetId), input.amount),
    ],
  };
}
