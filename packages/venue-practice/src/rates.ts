import type { AddressReader } from '@intafaced/address-reader';
import type { Amount } from '@intafaced/ledger-client/money';
import { HOUR_MS } from './account.js';

/**
 * External: a part of the exchange's own public liquidity vault (its `vaultDetails`, read 26 Dec 2026). It has a position in nearly every
 * market of the exchange's own list, and an account's statement names the published rate of each hour it held one. So one read, of weight 29,
 * says for 175 of 177 markets what `fundingHistory` says for one at a time, digit for digit.
 */
const IN_NEARLY_EVERY_MARKET = '0x010461c14e146ac35fe42271bdc1134ee31c703a';

/** The published rates by market and hour. */
export type RatesByMarket = ReadonlyMap<string, ReadonlyMap<number, Amount>>;

/** Null: the answer was not whole. */
export async function ratesOfMany(
  reads: Pick<AddressReader, 'funding'>,
  { startMs, nowMs }: { readonly startMs: number; readonly nowMs: number },
): Promise<RatesByMarket | null> {
  const lines = await reads.funding(IN_NEARLY_EVERY_MARKET, { fromMs: startMs, untilMs: nowMs }, 'first');
  if (lines === null) return null;
  const rates = new Map<string, Map<number, Amount>>();
  for (const { coin, atMs, rate, samples } of lines) {
    // External: the exchange sums an old day up into one line, and such a line has no hour's rate.
    if (samples !== undefined) continue;
    const hours = rates.get(coin) ?? new Map<number, Amount>();
    rates.set(coin, hours.set(Math.round(atMs / HOUR_MS) * HOUR_MS, rate));
  }
  return rates;
}
