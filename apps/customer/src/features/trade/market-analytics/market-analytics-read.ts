import { marketAnalyticsSchema } from '@intafaced/contracts/trade-market-analytics';
import { venueAnalyticsReadSchema } from '@intafaced/contracts/trade-venue-door';
import { VENUE_DOOR_OFF } from '../../../data/venue-market-states';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';

export const ANALYTICS_WINDOWS = ['5m', '1h', '24h'] as const;
export type AnalyticsWindow = (typeof ANALYTICS_WINDOWS)[number];

export function useMarketAnalytics(pair: string, window: AnalyticsWindow) {
  const { api } = useSession();
  const symbol = pair.toUpperCase().replace(/[-_]/, '/');
  const venueSymbol = pair.toUpperCase().replace(/[/_]/g, '-');
  return useResource(async (signal) => {
    const venue = await api.rest('/venue/analytics', venueAnalyticsReadSchema, { query: { symbol: venueSymbol, window }, signal });
    if (venue.ok || venue.code !== VENUE_DOOR_OFF) return venue;
    return api.rest(`/analytics/${encodeURIComponent(symbol)}`, marketAnalyticsSchema, { query: { window }, signal });
  }, `market-analytics:${symbol}:${window}`);
}
