import { marketAnalyticsSchema } from '@intafaced/contracts/trade-market-analytics';
import { venueAnalyticsReadSchema } from '@intafaced/contracts/trade-venue-door';
import { VENUE_DOOR_OFF } from '../../../data/venue-market-states';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';

export const ANALYTICS_WINDOWS = ['5m', '1h', '24h'] as const;
export type AnalyticsWindow = (typeof ANALYTICS_WINDOWS)[number];

/**
 * Who took liquidity in a named window (J-cex-spot-14 #9), for the analytics room and the desk's Who's trading tab. When
 * the user-venue door is on, figures come from `GET /api/v1/venue/analytics?symbol=&window=`, computed on read from the
 * venue's public trade tape; only when the door refuses `trade.user_venue_off` does it read our own engine's
 * `GET /api/v1/analytics/:symbol?window=`. A blank window is refused by the service; a reader always names one.
 * `pair`: "BTC-USDC", "BTC/USDC" or "BTC-PERP".
 */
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
