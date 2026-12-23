import { practiceCopy } from '../../../shared/practice-copy';
import { usePractice } from '../../../shared/practice';
import type { VenueMarket } from '../venue-api';
import { useVenueRead } from './shared-read';
import { useVenueApi } from './venue-words';

const MARKETS_MS = 5_000;

/** While real prices are away; `last` is when one last came. */
export type Away = { readonly last: string | null };

const isAway = (market: VenueMarket): boolean =>
  market.status === 'cancel_only' || (market.feed.known && market.feed.value.state === 'stale');

/**
 * Practice orders fill at the real market's prices, so while those are away nothing goes out but a cancel.
 * It shares the desk's own read of the markets, and asks nothing at a venue whose money isn't practice money.
 */
export function useAwayMarkets(): (symbol: string | undefined) => Away | null {
  const venue = useVenueApi();
  const practice = usePractice();
  const listing = useVenueRead((signal) => venue.markets(signal), practice ? 'venue-markets' : null, MARKETS_MS);
  const markets = practice ? listing.data?.value : undefined;
  return (symbol) => {
    const market = markets?.find((m) => m.symbol === symbol);
    if (!market || !isAway(market)) return null;
    return { last: market.feed.known ? market.feed.value.lastOracleUpdateAt : null };
  };
}

export const usePricesAway = (symbol: string | undefined): Away | null => useAwayMarkets()(symbol);

export type PracticeWords = ReturnType<typeof practiceCopy.useCopy>['t'];

export function lastPriceText(t: PracticeWords, { last }: Away, now: number): string {
  const seconds = last === null ? NaN : Math.max(0, Math.floor((now - Date.parse(last)) / 1000));
  if (Number.isNaN(seconds)) return t('awayUnknown');
  if (seconds < 60) return t('awaySince', { age: `${seconds} s` });
  if (seconds < 3600) return t('awaySince', { age: `${Math.floor(seconds / 60)} min` });
  return t('awaySince', { age: `${Math.floor(seconds / 3600)} h` });
}

export const awayText = (t: PracticeWords, away: Away, now = Date.now()): string =>
  `${t('away')} ${lastPriceText(t, away, now)} ${t('awayOnly')}`;
