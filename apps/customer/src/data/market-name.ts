const VENUE_PREFIX = /^([a-z0-9]+):(?=[^/]+$)/i;
export const marketName = (symbol: string): string => symbol.replace(VENUE_PREFIX, '');
export const marketCoin = (symbol: string): string =>
  marketName(symbol)
    .replace(/-PERP$/i, '')
    .split(/[/-]/)[0]!;
export const marketVenue = (symbol: string): string | null => VENUE_PREFIX.exec(symbol)?.[1] ?? null;
/** Whether a coin page can show this market: one of our main venue, a coin's future or its spot price in a dollar coin. A share, metal or index of another venue has none. */
export const onCoinPage = (symbol: string, quote: string, perp: boolean): boolean =>
  marketVenue(symbol) === null && (perp || quote === 'USDC' || quote === 'USDT');
export const venueNote = (symbol: string, shared: ReadonlySet<string>, main = ''): string => {
  const venue = shared.has(marketName(symbol)) ? (marketVenue(symbol) ?? main) : '';
  return venue ? `${venue} · ` : '';
};
export function sharedNames(symbols: readonly string[]): ReadonlySet<string> {
  const seen = new Map<string, string>();
  const shared = new Set<string>();
  for (const symbol of symbols) {
    const name = marketName(symbol);
    const first = seen.get(name);
    if (first === undefined) seen.set(name, symbol);
    else if (first !== symbol) shared.add(name);
  }
  return shared;
}
