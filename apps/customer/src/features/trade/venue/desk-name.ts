import { marketName, marketVenue, sharedNames } from '../../../data/market-name';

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
