const VENUE_PREFIX = /^([a-z0-9]+):(?=[^/]+$)/i;
export const marketName = (symbol: string): string => symbol.replace(VENUE_PREFIX, '');

export const marketVenue = (symbol: string): string | null => VENUE_PREFIX.exec(symbol)?.[1] ?? null;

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
