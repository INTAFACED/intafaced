import { marketName, marketVenue, sharedNames } from '../../../data/market-name';
import { clockTime, dayDate } from '../../../shared/time';

let alike: ReadonlySet<string> = new Set();
let coded: ReadonlySet<string> = new Set();

/** Told by the one read of a venue's market list. A name once found twice stays that way until the page is loaded again. */
export const tellListed = (listing: readonly { readonly symbol: string; readonly baseAsset: string }[]): void => {
  const names = listing.flatMap((one) => [one.symbol, one.baseAsset]);
  alike = new Set([...alike, ...sharedNames(names)]);
  coded = new Set([...coded, ...names.filter((name) => marketVenue(name) !== null)]);
};

/** What a person reads for a market or its coin on the desk. The venue's code stays only where two listed markets would read the same (a coin and a share both called STX), so nobody confirms an order on the wrong one. */
export const deskName = (symbol: string): string => (alike.has(marketName(symbol)) ? symbol : marketName(symbol));

/** A sentence written by our service or the venue, with each listed market in it read by its name. Anything else with a colon stays as it was written. */
export const namesIn = (sentence: string): string =>
  sentence.replace(/[a-z0-9]+:[a-z0-9]+(?:-PERP)?/gi, (code) => (coded.has(code) ? deskName(code) : code));

const WIRE_TIME = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z/g;
/** The two refusals that say when a market opened or closed here. */
const LISTING_TIMES: ReadonlySet<string> = new Set(['trade.venue_market_delisted', 'trade.venue_market_not_open']);

/** A refusal of our service, as a person reads it: markets by name, and the time of a listing in their own zone. It names the day, never "today", because the sentence can stay on the screen past midnight. */
export const serviceWords = (sentence: string, code: string | null | undefined): string => {
  const named = namesIn(sentence);
  if (!LISTING_TIMES.has(code ?? '')) return named;
  return named.replace(WIRE_TIME, (at) => (Number.isNaN(Date.parse(at)) ? at : `${dayDate(at)}, ${clockTime(at)}`));
};
