import { createContext, useContext } from 'react';
import type { VenueChartMarket } from '@intafaced/contracts/trade-venue-door';

export type ChartSource =
  | { readonly kind: 'engine' }
  | {
      readonly kind: 'venue';
      readonly venueId: string;
      readonly venueName: string;
      readonly test: boolean;
      readonly intervals: readonly string[];
      readonly asOf: number;
      readonly markets: readonly VenueChartMarket[];
    };

export const ENGINE_CHART_SOURCE: ChartSource = { kind: 'engine' };

export const ChartSourceContext = createContext<ChartSource>(ENGINE_CHART_SOURCE);

export function useChartSource(): ChartSource {
  return useContext(ChartSourceContext);
}
