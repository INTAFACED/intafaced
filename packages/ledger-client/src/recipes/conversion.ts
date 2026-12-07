import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { conversionInventory, houseFees, merchantClearing, merchantClearingHold, userAvailable, venueBoundary } from '../accounts.js';

/**
 * USD → USDT CONVERSION (W6, sandbox / testnet only).
 *
 * The hold moves the merchant's clearing into a purpose pot before any venue
 * call, so a second attempt cannot spend the same USD. The fill consumes that
 * hold and records the venue boundary: USD sits at the venue, USDT comes back.
 * Fee and spread the pricing rule locked go to house revenue. A zero fee or
 * spread is omitted.
 *
 * A fill under the quoted minimum settles directly onto house inventory in one
 * post (`fxConversionReverse`), without ever crediting the merchant's spendable
 * to-asset balance or house fees. It releases the filled portion of the clearing
 * hold back to merchant clearing, records both venue-boundary legs for the trade
 * that happened, and books both sides onto `pay:fx-inventory` (which runs
 * negative in the from-asset by that short; it is a treasury pot).
 */

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function requireNonNegative(name: string, value: Amount): void {
  if (value < 0n) throw new InvalidEntryError(`${name} must not be negative`);
}

export interface FxConversionInput {
  /** One conversion attempt. The idempotency key. */
  conversionId: string;
  merchantId: string;
  /** The merchant's own user account — where the USDT lands. */
  merchantUserId: string;
  /** Venue id, the boundary the inventory sits at. Not a balance we invent. */
  venueId: string;
  fromAsset: string;
  toAsset: string;
  /** From-asset size that actually moved (a partial fill is not the whole order). */
  fromAmount: Amount;
  /** To-asset the merchant receives, after venue commission. */
  toAmount: Amount;
  /** To-asset. Zero omits the leg. */
  feeAmount: Amount;
  /** To-asset. Zero omits the leg. */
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

/** Book a conversion fill. USD and USDT each sum to zero on their own. The from-asset leaves the hold, not free clearing. */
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

/**
 * Settle a below-minimum fill directly onto house inventory in one post,
 * without crediting the merchant's spendable balance or house fees. Releases
 * the filled portion of the clearing hold back to merchant clearing, records
 * the venue-boundary legs for the trade that happened, and books both sides
 * onto `pay:fx-inventory` (from-asset goes short by the filled amount;
 * to-asset receives the gross the venue delivered).
 */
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

/**
 * Reserve clearing for one attempt.
 * Posted after the intent row commits, keyed by that row id, and outside the
 * treasury advisory lock. A retry of the same id is the same hold.
 */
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
  /** The late-fill audit row. The idempotency key. Not an operator amount. */
  auditId: string;
  /**
   * `merchant`: USD leaves the clearing pot the absent-resolve restored, and
   * the merchant receives the net USDT.
   * `inventory`: clearing cannot cover, or the fill is under the original
   * minimum. The merchant keeps the USD already restored. House fx-inventory
   * takes the venue position. The merchant is not credited, and no fee is taken.
   */
  funding: 'merchant' | 'inventory';
}

/**
 * Book a late fill the venue had, after the hold was already released.
 *
 * `merchant` matches `fxConversion` except the USD source. That hold is gone:
 * the resolve put the USD back in clearing. This post spends clearing, credits
 * the merchant the net to-asset, and sends fee and spread to house revenue.
 *
 * `inventory` is the uncovered case and the below-minimum case. The merchant
 * already has the USD back. Crediting them USDT as well would pay them twice.
 * The venue legs are booked the same way the order books them, and both sides
 * land on fx-inventory: USD goes short by the filled from-amount, USDT is the
 * gross the venue delivered. No merchant leg. No fee leg.
 *
 * One key per audit row. A retry of the same audit is the same post. A second
 * body under that key conflicts.
 */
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

/**
 * Return reserved clearing that the venue did not fill.
 * `sequence` separates a full release from a partial remainder. A retry of the
 * same sequence must carry the same amount.
 */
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
