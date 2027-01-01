import type { VenueMarket } from '../../../features/trade/plain';
import { clockTime, dayDate } from '../../../shared/time';

export const coinOf = (market: string): string => market.replace(/-(?:PERP|USDC)$/, '').replace(/^[a-z0-9]+:/, '');

/** The coin that every amount of an order here is in. A list of markets can take another dollar than the one its prices are named in. */
export const paidIn = ({ marginAccount, quoteAsset }: Pick<VenueMarket, 'marginAccount' | 'quoteAsset'>): string =>
  marginAccount?.known ? marginAccount.value.collateralAsset : quoteAsset;

/** Reads on after "at", "since" and "until": the time alone when it was today, else "20:04 on 23 Dec". */
export function clock(at: string | number): string {
  if (Number.isNaN(new Date(at).getTime())) return 'later';
  const day = dayDate(at);
  return day === dayDate(Date.now()) ? clockTime(at) : `${clockTime(at)} on ${day}`;
}
