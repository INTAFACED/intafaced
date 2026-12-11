import { sum, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { insuranceFund, merchantClearing, merchantProceeds, railBoundary, userAvailable } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function requireNonNegative(name: string, value: Amount): void {
  if (value < 0n) throw new InvalidEntryError(`${name} cannot be negative`);
}

export interface ChargebackInput {
  disputeId: string;
  paymentId: string;
  merchantId: string;
  merchantUserId: string;
  assetId: string;
  rail: string;

  fromClearing: Amount;

  fromMerchantBalance: Amount;
  settledPot?: 'proceeds' | 'user';
}

function settledLeg(input: ChargebackInput): AccountRef {
  return input.settledPot === 'user'
    ? userAvailable(input.merchantUserId, input.assetId)
    : merchantProceeds(input.merchantId, input.assetId);
}

function chargebackTotal(input: ChargebackInput, label: string): Amount {
  requireNonNegative('clearing leg', input.fromClearing);
  requireNonNegative('merchant balance leg', input.fromMerchantBalance);
  const total = sum([input.fromClearing, input.fromMerchantBalance]);
  requirePositive(label, total);
  return total;
}

export function chargebackOpen(input: ChargebackInput): PostRequest {
  const total = chargebackTotal(input, 'chargeback amount');

  const entries: EntryInput[] = [
    ...(input.fromClearing > 0n ? [credit(merchantClearing(input.merchantId, input.assetId), input.fromClearing)] : []),
    ...(input.fromMerchantBalance > 0n ? [credit(settledLeg(input), input.fromMerchantBalance)] : []),
    debit(railBoundary(input.rail, input.assetId), total),
  ];

  return {
    idempotencyKey: `pay.chargeback.open:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.opened',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
      fromClearing: input.fromClearing.toString(),
      fromMerchantBalance: input.fromMerchantBalance.toString(),
    },
    entries,
  };
}

export interface ChargebackShortfallInput {
  disputeId: string;
  paymentId: string;
  merchantId: string;
  assetId: string;
  rail: string;
  amount: Amount;
}

export function chargebackShortfall(input: ChargebackShortfallInput): PostRequest {
  requirePositive('chargeback shortfall', input.amount);
  return {
    idempotencyKey: `pay.chargeback.shortfall:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.shortfall.covered',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
    },
    entries: [credit(insuranceFund(input.assetId), input.amount), debit(railBoundary(input.rail, input.assetId), input.amount)],
  };
}

export function chargebackWon(input: ChargebackInput): PostRequest {
  const total = chargebackTotal(input, 'recovered chargeback amount');

  const entries: EntryInput[] = [
    credit(railBoundary(input.rail, input.assetId), total),
    ...(input.fromClearing > 0n ? [debit(merchantClearing(input.merchantId, input.assetId), input.fromClearing)] : []),
    ...(input.fromMerchantBalance > 0n ? [debit(settledLeg(input), input.fromMerchantBalance)] : []),
  ];

  return {
    idempotencyKey: `pay.chargeback.won:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.won',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
      fromClearing: input.fromClearing.toString(),
      fromMerchantBalance: input.fromMerchantBalance.toString(),
    },
    entries,
  };
}

export function chargebackShortfallRecovered(input: ChargebackShortfallInput): PostRequest {
  requirePositive('recovered shortfall', input.amount);
  return {
    idempotencyKey: `pay.chargeback.shortfall.recovered:${input.disputeId}`,
    module: 'pay',
    reason: 'pay.chargeback.shortfall.recovered',
    meta: {
      disputeId: input.disputeId,
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      rail: input.rail,
    },
    entries: [credit(railBoundary(input.rail, input.assetId), input.amount), debit(insuranceFund(input.assetId), input.amount)],
  };
}
