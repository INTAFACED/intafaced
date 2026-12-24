export function venueMarketNamed<M extends { symbol: string }>(markets: readonly M[], symbol: string | null): M | undefined {
  if (symbol === null) return undefined;
  const exact = markets.find((m) => m.symbol === symbol);
  if (exact) return exact;
  const wanted = symbol.toUpperCase();
  const alike = markets.filter((m) => m.symbol.toUpperCase() === wanted);
  return alike.length === 1 ? alike[0] : undefined;
}
