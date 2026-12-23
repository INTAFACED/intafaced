import { marketName, sharedNames } from '../../../data/market-name';

let alike: ReadonlySet<string> = new Set();

/** Told by the one read of a venue's market list. A name once found twice stays that way until the page is loaded again. */
export const tellListed = (listing: readonly { readonly symbol: string; readonly baseAsset: string }[]): void => {
  alike = new Set([...alike, ...sharedNames(listing.flatMap((one) => [one.symbol, one.baseAsset]))]);
};

/** What a person reads for a market or its coin on the desk. The venue's code stays only where two listed markets would read the same (a coin and a share both called STX), so nobody confirms an order on the wrong one. */
export const deskName = (symbol: string): string => (alike.has(marketName(symbol)) ? symbol : marketName(symbol));
