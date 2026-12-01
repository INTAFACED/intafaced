import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenueFill } from '../../../features/trade/venue-api';

/** One closed position in History (J-derivatives-01 #11): its realised result and fees, summed from the venue's fills. */
export interface ClosedPosition {
  readonly symbol: string;
  readonly closedAt: string;
  readonly realised: string;
  readonly venueFee: string;
  readonly builderFee: string;
}

/** The closed positions the venue's fills record. */
export function closedPositionsOf(fills: readonly VenueFill[]): ClosedPosition[] {
  const closing = fills.filter((f) => f.realisedPnl !== null);
  const bySymbol = new Map<string, VenueFill[]>();
  for (const f of fills) if (closing.some((c) => c.symbol === f.symbol)) bySymbol.set(f.symbol, [...(bySymbol.get(f.symbol) ?? []), f]);
  return [...bySymbol.entries()].map(([symbol, list]) => ({
    symbol,
    closedAt: list[list.length - 1]!.filledAt,
    realised: formatAmount(list.reduce((t, f) => t + (f.realisedPnl === null ? 0n : parseAmount(f.realisedPnl)), 0n)),
    venueFee: formatAmount(list.reduce((t, f) => t + parseAmount(f.venueFee), 0n)),
    builderFee: formatAmount(list.reduce((t, f) => t + parseAmount(f.builderFee), 0n)),
  }));
}
