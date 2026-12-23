import { liveBest, liveBook, liveTape } from './live-updates';
import { VENUE_POLL_MS } from './poll';
import { useVenueRead } from './shared-read';
import { useVenueApi } from './venue-words';

export { liveBest, liveBook, liveCandles, liveTape, mergePrints, withLiveCandle } from './live-updates';

export function useVenueBest(symbol: string, everyMs: number = VENUE_POLL_MS) {
  const venue = useVenueApi();
  return useVenueRead((signal) => venue.bestPrices(symbol, signal), `best:${symbol}`, everyMs, liveBest(symbol));
}

export function useVenueBook(symbol: string, depth: number) {
  const venue = useVenueApi();
  return useVenueRead((signal) => venue.book(symbol, depth, signal), `venue-book:${symbol}`, VENUE_POLL_MS, liveBook(symbol, depth));
}

export function useVenueTape(symbol: string, limit: number, enabled = true) {
  const venue = useVenueApi();
  return useVenueRead(
    (signal) => venue.trades(symbol, limit, signal),
    enabled ? `venue-tape:${symbol}` : null,
    VENUE_POLL_MS,
    liveTape(symbol, limit),
  );
}
