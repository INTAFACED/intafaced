import { useMemo } from 'react';
import { useVenueMode } from '../use-venue-mode';
import { withOwnRates } from '../screen/futures/own-rates';
import type { TradeFacts } from '../screen/futures/typed-trade';
import { liveBest } from './live-updates';
import { VENUE_POLL_MS } from './poll';
import { useVenueRead } from './shared-read';
import { useVenueApi } from './venue-words';

const FEE_TIER_POLL_MS = 60_000;
const FEE_TIER_RETRY_MS = 10_000;

/**
 * What the ticket sizes an order with, read for one market while a trade is being typed elsewhere. The reads are the desk's own, by the
 * same names, so on the desk they cost nothing more. Null: it could not be read. Nothing is worked out from a part of it.
 */
export function useTradeFacts(symbol: string | null, owner: string | null): (asked: string) => TradeFacts | 'reading' | null {
  const venue = useVenueApi();
  const mode = useVenueMode(symbol === null);
  const status = mode.mode === 'on' && mode.status.available ? mode.status : null;
  const listing = useVenueRead((signal) => venue.markets(signal), symbol === null ? null : 'venue-markets', VENUE_POLL_MS);
  const market = listing.data?.value.find((one) => one.symbol === symbol) ?? null;
  const needsTier = owner !== null && status !== null && market !== null && !(market.makerFeeBps.known && market.takerFeeBps.known);
  const venueId = status?.venue.id;
  const tier = useVenueRead(
    (signal) => venue.feeTier(owner ?? '', signal, venueId),
    needsTier ? `acct-tier:${venueId}:${owner}` : null,
    FEE_TIER_POLL_MS,
    undefined,
    FEE_TIER_RETRY_MS,
  );
  const best = useVenueRead(
    (signal) => venue.bestPrices(symbol ?? '', signal),
    symbol === null ? null : `best:${symbol}`,
    VENUE_POLL_MS,
    symbol === null ? undefined : liveBest(symbol),
  );
  const own = tier.data?.value.account?.perpetual ?? null;
  const facts = useMemo((): TradeFacts | 'reading' | null => {
    const failed =
      mode.mode === 'off' || (listing.data === null && listing.failure !== null) || (best.data === null && best.failure !== null);
    if (failed || (needsTier && tier.data === null && tier.failure !== null)) return null;
    if (!status || listing.data === null || best.data === null || (needsTier && tier.data === null)) return 'reading';
    const priced = market && withOwnRates([market], own)[0];
    if (!priced) return null;
    return {
      market: priced,
      builderBps: status.builder?.feeBps ?? null,
      feesUnread: false,
      book: { bid: best.data.value.bid, ask: best.data.value.ask },
      slippageCapBps: best.data.slippageCapBps.known ? best.data.slippageCapBps.value : null,
    };
  }, [mode.mode, status, listing, best, tier, needsTier, market, own]);
  return (asked) => (asked === symbol ? facts : null);
}
