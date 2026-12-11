import { MISMATCH_CLASSIFICATIONS, MISMATCH_KINDS } from '@intafaced/contracts/p2p-procedures';
import type { Amount } from '@intafaced/ledger-client';
import { PricingError, quantiseFiat } from './pricing.js';

export type MismatchKind = (typeof MISMATCH_KINDS)[number];

export type MismatchClassification = (typeof MISMATCH_CLASSIFICATIONS)[number];

export interface MismatchReport {
  readonly tradeId: string;
  readonly kind: MismatchKind;
  readonly amountReceived: Amount;
  readonly expected: Amount;
  readonly classification: MismatchClassification;
  readonly toleranceBps: number | null;
  readonly reportedAt: Date;
}

export function parseToleranceBps(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined || !Number.isSafeInteger(raw) || raw < 0 || raw > 10_000) return null;
  return raw;
}

export function assertMismatchAmount(kind: MismatchKind, received: Amount, expected: Amount, fiatCurrency: string): void {
  if (received <= 0n) throw new PricingError('The amount received must be positive', 'p2p.invalid_amount');
  if (quantiseFiat(received, fiatCurrency, 'floor') !== received) {
    throw new PricingError(`A ${fiatCurrency} amount has no finer unit than the currency's own`, 'p2p.invalid_amount');
  }
  if (kind === 'over' ? received <= expected : received >= expected) {
    throw new PricingError(
      kind === 'over' ? 'An overpayment is more than the order amount' : 'An underpayment or part payment is less than the order amount',
      'p2p.invalid_amount',
    );
  }
}

export function classifyMismatch(received: Amount, expected: Amount, toleranceBps: number | null): MismatchClassification {
  if (toleranceBps === null) return 'reported';
  const diff = received > expected ? received - expected : expected - received;
  return diff * 10_000n <= expected * BigInt(toleranceBps) ? 'within_tolerance' : 'outside_tolerance';
}
