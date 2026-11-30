import type { Amount } from '@intafaced/ledger-client';
import { effectivePrice, type PriceType } from './pricing.js';

/**
 * P-ads-merchant-03 (J-p2p-03 #3): the price guard rails.
 *
 * The owner publishes `P2P_PRICE_MAX_DEVIATION_BPS`, how far an ad's price may sit from the reference price of its pair,
 * in basis points either way. An ad whose resolved price is further away is hidden from the board with the reason
 * `price_out_of_range`: at post, when the reference already says so, and by the sweep when the reference moves (or the
 * maker edits the price) out of the band. The sweep restores it once it is back inside. Pure, no I/O.
 *
 * Blank is unset: no band is published, so no ad is hidden by it (the spec's "ads are not hidden by an unset policy");
 * nothing is shown as a limit. A set value that is not a whole number from 1 to 10000 refuses to start.
 * With no reference for the pair nothing is judged: a fixed ad stays listed and a floating one cannot post anyway.
 */
const PRICE_GUARD_SETTING = 'P2P_PRICE_MAX_DEVIATION_BPS';

export class PriceGuardBootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PriceGuardBootError';
  }
}

/** The published band in basis points, or null when blank. */
export function parsePriceGuardBps(raw: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (value === '') return null;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 10_000) {
    throw new PriceGuardBootError(`${PRICE_GUARD_SETTING} must be blank or a whole number of basis points from 1 to 10000`);
  }
  return Number(value);
}

/** The price an ad trades at against `reference`: its own when fixed, the reference times its multiplier when floating. */
export function resolvedAdPrice(ad: { priceType: PriceType; price: Amount }, reference: Amount): Amount {
  return effectivePrice({ priceType: ad.priceType, price: ad.price, referencePrice: reference });
}

/**
 * Whether `price` sits further from `reference` than `maxBps` basis points. Exact: |price − reference| × 10000 against
 * maxBps × reference, both in the same scaled units, so no rounding decides the edge; exactly on the band is inside.
 */
export function outsideBand(price: Amount, reference: Amount, maxBps: number): boolean {
  if (reference <= 0n) return false;
  const gap = price > reference ? price - reference : reference - price;
  return gap * 10_000n > BigInt(maxBps) * reference;
}

/** Whether the ad is outside the band at this reference; false when no band is published or there is no reference. */
export function adOutsideBand(
  ad: { priceType: PriceType; price: Amount },
  reference: Amount | null,
  maxBps: number | null | undefined,
): boolean {
  if (maxBps == null || reference === null || reference <= 0n) return false;
  return outsideBand(resolvedAdPrice(ad, reference), reference, maxBps);
}
