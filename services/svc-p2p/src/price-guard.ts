import type { Amount } from '@intafaced/ledger-client';
import { effectivePrice, type PriceType } from './pricing.js';

const PRICE_GUARD_SETTING = 'P2P_PRICE_MAX_DEVIATION_BPS';

export class PriceGuardBootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PriceGuardBootError';
  }
}

export function parsePriceGuardBps(raw: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (value === '') return null;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 10_000) {
    throw new PriceGuardBootError(`${PRICE_GUARD_SETTING} must be blank or a whole number of basis points from 1 to 10000`);
  }
  return Number(value);
}

export function resolvedAdPrice(ad: { priceType: PriceType; price: Amount }, reference: Amount): Amount {
  return effectivePrice({ priceType: ad.priceType, price: ad.price, referencePrice: reference });
}

export function outsideBand(price: Amount, reference: Amount, maxBps: number): boolean {
  if (reference <= 0n) return false;
  const gap = price > reference ? price - reference : reference - price;
  return gap * 10_000n > BigInt(maxBps) * reference;
}

export function adOutsideBand(
  ad: { priceType: PriceType; price: Amount },
  reference: Amount | null,
  maxBps: number | null | undefined,
): boolean {
  if (maxBps == null || reference === null || reference <= 0n) return false;
  return outsideBand(resolvedAdPrice(ad, reference), reference, maxBps);
}
