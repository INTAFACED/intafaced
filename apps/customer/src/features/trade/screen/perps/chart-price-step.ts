import { useRef } from 'react';
import { priceStepOf } from './price-step';

type Priced = { readonly symbol: string; readonly tickSize: string; readonly priceSignificantFigures?: number | null };

export function useChartPriceStep(market: Priced, price: string | null, bySignificance: boolean): string {
  const held = useRef<{ readonly symbol: string; readonly step: string } | null>(null);
  if (!bySignificance) return market.tickSize;
  if (held.current?.symbol !== market.symbol)
    held.current = price === null ? null : { symbol: market.symbol, step: priceStepOf(market, price) };
  return held.current?.step ?? market.tickSize;
}
