import type { Amount } from '@intafaced/ledger-client';

export interface RailConfirmation {
  readonly confirmationId: string;
  readonly currency: string;
  readonly amount: Amount;
  readonly reference: string;
}

export interface PaymentRail {
  readonly methods: ReadonlySet<string>;
  confirmation(order: { tradeId: string; sellerId: string; method: string; reference: string }): Promise<RailConfirmation | null>;
}

export type RailMismatch = 'currency' | 'amount' | 'reference';

function normaliseReference(reference: string): string {
  return reference.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function railMismatch(
  order: { fiatCurrency: string; fiatAmount: Amount; reference: string },
  confirmation: RailConfirmation,
): RailMismatch | null {
  if (confirmation.currency !== order.fiatCurrency) return 'currency';
  if (confirmation.amount !== order.fiatAmount) return 'amount';
  if (normaliseReference(confirmation.reference) !== normaliseReference(order.reference)) return 'reference';
  return null;
}
