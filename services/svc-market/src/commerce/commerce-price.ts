import { formatAmount, parseAmount, MoneyError } from '@intafaced/ledger-client';

export function decimalPriceFromDriver(price: unknown): string {
  if (typeof price !== 'string') {
    throw new MoneyError(`Amount must be a decimal string, got ${typeof price}`);
  }
  return formatAmount(parseAmount(price));
}

export function purchasePriceTermsMatch(rowPrice: unknown, claimedPrice: string): boolean {
  if (typeof rowPrice !== 'string') return false;
  return formatAmount(parseAmount(rowPrice)) === claimedPrice;
}
