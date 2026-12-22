/**
 * INTAFACED's own services behind the plug. Each question about money has one answer here, worked out in one place from
 * the services' own figures. `services.ts` has what a send needs: the sign-in, the wallet and the venue. What isn't
 * connected yet says so and is never empty or zero.
 */
import type { Known, Live, Plug } from '../plug';
import * as account from './account';
import { acts } from './act';
import * as market from './market';

export { start } from './services';

const NOT_YET: Known<never> = { is: 'unknown', why: 'Not connected yet.' };
const notYet: Live<never> = { read: () => NOT_YET, watch: () => () => undefined };

export const plug: Plug = {
  mode: 'test',
  who: account.who,
  markets: market.markets,
  quotes: market.quotes,
  quote: market.quote,
  book: market.book,
  prints: market.prints,
  candles: market.candles,
  account: account.account,
  worth: (range, of) => (of === 'everything' ? notYet : account.worth(range)),
  change: () => notYet,
  holdings: account.holdings,
  positions: account.positions,
  orders: account.orders,
  fills: account.fills,
  past: account.past,
  events: account.events,
  dangers: notYet,
  holds: notYet,
  watchlist: { ...notYet, set: () => undefined },
  ...acts,
};
