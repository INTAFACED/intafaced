import { fiat, isSupportedFiat } from '@intafaced/config';
import { SCALE, compare, formatAmount, mul, type Amount, type Rounding } from '@intafaced/ledger-client';

export class PricingError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'p2p.unsupported_fiat'
      | 'p2p.reference_price_unavailable'
      | 'p2p.price_out_of_range'
      | 'p2p.amount_below_min'
      | 'p2p.amount_above_max'
      | 'p2p.insufficient_offer_liquidity'
      | 'p2p.invalid_amount'
      | 'p2p.offer_methods_required'
      | 'p2p.offer_method_no_destination',
  ) {
    super(message);
    this.name = 'PricingError';
  }
}

export type PriceType = 'fixed' | 'float';

export interface ReferencePriceSource {
  price(asset: string, fiatCurrency: string): Promise<Amount | null>;
}

function minorUnitQuantum(fiatCurrency: string): Amount {
  const currency = fiat(fiatCurrency);
  if (!currency) throw new PricingError(`Unknown fiat currency "${fiatCurrency}"`, 'p2p.unsupported_fiat');
  return SCALE / 10n ** BigInt(currency.minorUnits);
}

export function quantiseFiat(value: Amount, fiatCurrency: string, rounding: Rounding = 'half-up'): Amount {
  return roundToQuantum(value, minorUnitQuantum(fiatCurrency), rounding);
}

function roundToQuantum(value: Amount, quantum: Amount, rounding: Rounding): Amount {
  if (quantum <= 0n) throw new PricingError('Currency quantum must be positive', 'p2p.invalid_amount');
  const negative = value < 0n;
  const abs = negative ? -value : value;

  const whole = abs / quantum;
  const remainder = abs % quantum;
  let units = whole;

  if (remainder !== 0n) {
    switch (rounding) {
      case 'ceil':
        if (!negative) units += 1n;
        break;
      case 'floor':
        if (negative) units += 1n;
        break;
      case 'half-up':
        if (remainder * 2n >= quantum) units += 1n;
        break;
    }
  }

  const result = units * quantum;
  return negative ? -result : result;
}

export interface EffectivePriceInput {
  priceType: PriceType;
  price: Amount;
  referencePrice?: Amount | null;
}

export function effectivePrice(input: EffectivePriceInput): Amount {
  if (input.price <= 0n) throw new PricingError('Offer price must be positive', 'p2p.invalid_amount');

  if (input.priceType === 'fixed') return input.price;

  const reference = input.referencePrice;
  if (reference === undefined || reference === null || reference <= 0n) {
    throw new PricingError(
      'Floating offer has no reference price — refusing to take rather than invent one',
      'p2p.reference_price_unavailable',
    );
  }

  const priced = mul(reference, input.price, 'half-up');
  if (priced <= 0n) {
    throw new PricingError('Floating price resolved to zero', 'p2p.reference_price_unavailable');
  }
  return priced;
}

export interface OfferBounds {
  minAmt: Amount;
  maxAmt: Amount;
  remainingAmt: Amount;
}

export function assertWithinBounds(amount: Amount, bounds: OfferBounds): void {
  if (amount <= 0n) throw new PricingError('Trade amount must be positive', 'p2p.invalid_amount');

  if (compare(amount, bounds.minAmt) < 0) {
    throw new PricingError(
      `Amount ${formatAmount(amount)} is below the offer minimum ${formatAmount(bounds.minAmt)}`,
      'p2p.amount_below_min',
    );
  }
  if (compare(amount, bounds.maxAmt) > 0) {
    throw new PricingError(
      `Amount ${formatAmount(amount)} is above the offer maximum ${formatAmount(bounds.maxAmt)}`,
      'p2p.amount_above_max',
    );
  }
  if (compare(amount, bounds.remainingAmt) > 0) {
    throw new PricingError(
      `Offer has ${formatAmount(bounds.remainingAmt)} remaining, ${formatAmount(amount)} requested`,
      'p2p.insufficient_offer_liquidity',
    );
  }
}

export interface QuoteInput {
  amount: Amount;
  priceType: PriceType;
  price: Amount;
  referencePrice?: Amount | null;
  fiatCurrency: string;
}

export interface Quote {
  readonly amount: Amount;
  readonly price: Amount;
  readonly fiatAmount: Amount;
}

export function quote(input: QuoteInput): Quote {
  if (!isSupportedFiat(input.fiatCurrency)) {
    throw new PricingError(`Fiat currency "${input.fiatCurrency}" is not enabled`, 'p2p.unsupported_fiat');
  }

  const price = effectivePrice(input);
  const raw = mul(input.amount, price, 'half-up');
  const fiatAmount = quantiseFiat(raw, input.fiatCurrency);

  if (fiatAmount <= 0n) {
    throw new PricingError(`Trade rounds to zero ${input.fiatCurrency} — increase the amount`, 'p2p.invalid_amount');
  }

  return { amount: input.amount, price, fiatAmount };
}

export function partiesFor(side: 'buy' | 'sell', makerId: string, takerId: string): { sellerId: string; buyerId: string } {
  return side === 'sell' ? { sellerId: makerId, buyerId: takerId } : { sellerId: takerId, buyerId: makerId };
}
