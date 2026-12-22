/**
 * INTAFACED's own services behind the plug: the reads. Each question about money has one answer here, worked out in one
 * place from the services' own figures. `services.ts` has what a send needs: the sign-in, the wallet and the venue.
 */
import type { Plug } from '../plug';
import * as account from './account';
import * as market from './market';

export { start } from './services';

export type Reads = Pick<
  Plug,
  | 'who'
  | 'markets'
  | 'quotes'
  | 'quote'
  | 'book'
  | 'prints'
  | 'candles'
  | 'account'
  | 'worth'
  | 'holdings'
  | 'positions'
  | 'orders'
  | 'fills'
  | 'events'
>;

export const reads: Reads = {
  who: account.who,
  markets: market.markets,
  quotes: market.quotes,
  quote: market.quote,
  book: market.book,
  prints: market.prints,
  candles: market.candles,
  account: account.account,
  worth: account.worth,
  holdings: account.holdings,
  positions: account.positions,
  orders: account.orders,
  fills: account.fills,
  events: account.events,
};
