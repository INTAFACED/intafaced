import { practiceCopy } from '../../../shared/practice-copy';
import { usePractice } from '../../../shared/practice';
import type { VenueIntent, VenueMarket } from '../venue-api';
import type { ActionResult } from './send-action';
import { VENUE_IDLE_POLL_MS } from './poll';
import { useVenueRead } from './shared-read';
import { useVenueApi } from './venue-words';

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
  const listing = useVenueRead((signal) => venue.markets(signal), practice ? 'venue-markets' : null, VENUE_IDLE_POLL_MS);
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

/** The market of the order this sends, or none: a cancel and a change of settings go out whatever the prices do. */
function orderedMarket(intent: VenueIntent): string | undefined {
  if (intent.kind === 'place_orders') return intent.orders[0]?.symbol;
  return intent.kind === 'place_order' || intent.kind === 'amend_order' || intent.kind === 'replace_order' ? intent.symbol : undefined;
}

export function awayRefusal(
  t: PracticeWords,
  awayOf: (symbol: string | undefined) => Away | null,
  intent: VenueIntent,
): ActionResult | null {
  const away = awayOf(orderedMarket(intent));
  return away && { kind: 'refused', code: 'trade.venue.feed_stale', message: awayText(t, away), beforeWallet: true };
}
