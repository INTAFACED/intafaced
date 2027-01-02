import type { UserVenue } from '@intafaced/venue-contracts';

/**
 * Whether this market counts in dollars. The exchange's own list does. Another list can have another coin behind it, and 120 PURR aren't $120: neither is
 * what lies there, nor what a move costs.
 */
export async function countsInDollars(venue: UserVenue, symbol: string): Promise<boolean> {
  if (!symbol.includes(':')) return true;
  try {
    const market = (await venue.markets(null)).value.find((one) => one.symbol === symbol);
    const rule = market?.marginAccount;
    if (rule?.known) return rule.value.collateralAsset === 'USDC';
    // Practice has one balance across lists and no separate margin account. Other venues can quote in dollars but settle in another coin.
    return venue.venue.practice === true && market?.kind === 'perpetual' && rule?.known === false && market.marginBalance === 'USDC';
  } catch {
    return false;
  }
}

/** The same for several markets at once. */
export async function dollarMarkets(venue: UserVenue, symbols: readonly string[]): Promise<(symbol: string) => boolean> {
  const all = await Promise.all([...new Set(symbols)].map(async (one) => ((await countsInDollars(venue, one)) ? [one] : [])));
  const counts = new Set(all.flat());
  return (symbol) => counts.has(symbol);
}
