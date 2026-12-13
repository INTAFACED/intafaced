import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { conversionInventory, houseFees, merchantClearing, merchantClearingHold, userAvailable, venueBoundary } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function requireNonNegative(name: string, value: Amount): void {
  if (value < 0n) throw new InvalidEntryError(`${name} must not be negative`);
}

export interface FxConversionInput {
  conversionId: string;
  merchantId: string;
  merchantUserId: string;
  venueId: string;
  fromAsset: string;
  toAsset: string;
  fromAmount: Amount;
  toAmount: Amount;
  feeAmount: Amount;
  spreadAmount: Amount;
}

export interface FxConversionHoldInput {
  conversionId: string;
  merchantId: string;
  fromAsset: string;
  amount: Amount;
}

function assertId(conversionId: string): void {
  if (!conversionId.trim()) throw new InvalidEntryError('conversionId is required');
}

function assertInput(input: FxConversionInput): void {
  assertId(input.conversionId);
  if (!input.venueId.trim()) throw new InvalidEntryError('venueId is required');
  if (input.fromAsset === input.toAsset) throw new InvalidEntryError('conversion assets must differ');
  requirePositive('conversion from amount', input.fromAmount);
  requirePositive('conversion to amount', input.toAmount);
  requireNonNegative('conversion fee', input.feeAmount);
  requireNonNegative('conversion spread', input.spreadAmount);
}

function assertHold(input: FxConversionHoldInput): void {
  assertId(input.conversionId);
  if (!input.merchantId.trim()) throw new InvalidEntryError('merchantId is required');
  if (!input.fromAsset.trim()) throw new InvalidEntryError('fromAsset is required');
  requirePositive('conversion hold amount', input.amount);
}

export function fxConversion(input: FxConversionInput): PostRequest {
  assertInput(input);
  const grossTo = input.toAmount + input.feeAmount + input.spreadAmount;
  return {
    idempotencyKey: `pay.conversion:${input.conversionId}`,
    module: 'pay',
    reason: 'pay.conversion.booked',
    meta: {
      conversionId: input.conversionId,
      merchantId: input.merchantId,
      venueId: input.venueId,
      fromAsset: input.fromAsset,
      toAsset: input.toAsset,
    },
    entries: [
      credit(merchantClearingHold(input.merchantId, input.fromAsset, input.conversionId), input.fromAmount),
      debit(venueBoundary(input.venueId, input.fromAsset), input.fromAmount),
      credit(venueBoundary(input.venueId, input.toAsset), grossTo),
      debit(userAvailable(input.merchantUserId, input.toAsset), input.toAmount),
      ...(input.feeAmount > 0n ? [debit(houseFees('pay', input.toAsset), input.feeAmount)] : []),
      ...(input.spreadAmount > 0n ? [debit(houseFees('pay', input.toAsset), input.spreadAmount)] : []),
    ],
  };
}

export function fxConversionReverse(input: FxConversionInput): PostRequest {
  assertInput(input);
  const grossTo = input.toAmount + input.feeAmount + input.spreadAmount;
  return {
    idempotencyKey: `pay.conversion.reverse:${input.conversionId}`,
    module: 'pay',
    reason: 'pay.conversion.reversed',
    meta: {
      conversionId: input.conversionId,
      merchantId: input.merchantId,
      venueId: input.venueId,
      fromAsset: input.fromAsset,
      toAsset: input.toAsset,
    },
    entries: [
      credit(merchantClearingHold(input.merchantId, input.fromAsset, input.conversionId), input.fromAmount),
      debit(merchantClearing(input.merchantId, input.fromAsset), input.fromAmount),
      credit(conversionInventory(input.fromAsset), input.fromAmount),
      debit(venueBoundary(input.venueId, input.fromAsset), input.fromAmount),
      credit(venueBoundary(input.venueId, input.toAsset), grossTo),
      debit(conversionInventory(input.toAsset), grossTo),
    ],
  };
}

export function fxConversionHold(input: FxConversionHoldInput): PostRequest {
  assertHold(input);
  return {
    idempotencyKey: `pay.conversion.hold:${input.conversionId}`,
    module: 'pay',
    reason: 'pay.conversion.held',
    meta: { conversionId: input.conversionId, merchantId: input.merchantId, fromAsset: input.fromAsset },
    entries: [
      credit(merchantClearing(input.merchantId, input.fromAsset), input.amount),
      debit(merchantClearingHold(input.merchantId, input.fromAsset, input.conversionId), input.amount),
    ],
  };
}

export interface FxConversionLateFillInput extends FxConversionInput {
  auditId: string;
  funding: 'merchant' | 'inventory';
}

export function fxConversionLateFill(input: FxConversionLateFillInput): PostRequest {
  assertInput(input);
  if (!input.auditId.trim()) throw new InvalidEntryError('auditId is required');
  if (input.funding !== 'merchant' && input.funding !== 'inventory') {
    throw new InvalidEntryError('late fill funding must be merchant or inventory');
  }
  const grossTo = input.toAmount + input.feeAmount + input.spreadAmount;
  const meta = {
    auditId: input.auditId.trim(),
    conversionId: input.conversionId,
    merchantId: input.merchantId,
    venueId: input.venueId,
    funding: input.funding,
    fromAsset: input.fromAsset,
    toAsset: input.toAsset,
  };
  if (input.funding === 'inventory') {
    return {
      idempotencyKey: `pay.conversion.late:${input.auditId.trim()}`,
      module: 'pay',
      reason: 'pay.conversion.late_shortfall',
      meta,
      entries: [
        credit(conversionInventory(input.fromAsset), input.fromAmount),
        debit(venueBoundary(input.venueId, input.fromAsset), input.fromAmount),
        credit(venueBoundary(input.venueId, input.toAsset), grossTo),
        debit(conversionInventory(input.toAsset), grossTo),
      ],
    };
  }
  return {
    idempotencyKey: `pay.conversion.late:${input.auditId.trim()}`,
    module: 'pay',
    reason: 'pay.conversion.late_booked',
    meta,
    entries: [
      credit(merchantClearing(input.merchantId, input.fromAsset), input.fromAmount),
      debit(venueBoundary(input.venueId, input.fromAsset), input.fromAmount),
      credit(venueBoundary(input.venueId, input.toAsset), grossTo),
      debit(userAvailable(input.merchantUserId, input.toAsset), input.toAmount),
      ...(input.feeAmount > 0n ? [debit(houseFees('pay', input.toAsset), input.feeAmount)] : []),
      ...(input.spreadAmount > 0n ? [debit(houseFees('pay', input.toAsset), input.spreadAmount)] : []),
    ],
  };
}

export function fxConversionRelease(input: FxConversionHoldInput & { sequence?: number }): PostRequest {
  assertHold(input);
  return {
    idempotencyKey: `pay.conversion.release:${input.conversionId}:${input.sequence ?? 0}`,
    module: 'pay',
    reason: 'pay.conversion.released',
    meta: { conversionId: input.conversionId, merchantId: input.merchantId, fromAsset: input.fromAsset },
    entries: [
      credit(merchantClearingHold(input.merchantId, input.fromAsset, input.conversionId), input.amount),
      debit(merchantClearing(input.merchantId, input.fromAsset), input.amount),
    ],
  };
}
