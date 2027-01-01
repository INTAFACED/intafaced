import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { spotKeys } from './spot-keys.js';
import type { SpotConditional } from './spot-conditional-store.js';

/** Whoever got in just before the freeze must not have set it. */
export const SET_BEFORE_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a stop on a coin goes on while its owner has the account frozen: it only sells that coin into dollars of the same
 * account, and it stood as it is now for more than a day before the freeze. Whatever can still buy, and a pair whose entry waits, ends with it.
 */
export const staysInFreeze = (row: SpotConditional, since: Date): boolean => {
  const sells =
    (row.side === 'sell' && (row.kind === 'stop_market' || row.kind === 'stop_limit' || row.kind === 'oco')) ||
    (row.side === 'buy' && row.kind === 'bracket' && row.exitQuantity !== null);
  const stands = row.status === 'armed' || row.status === 'open' || row.status === 'firing';
  return sells && stands && since.getTime() - row.termsAt.getTime() > SET_BEFORE_MS;
};

/** Whether this order is the sale that stop was set for and nothing else: its coin, its price, never more of it, from the account it stands on. */
export const isItsSale = (row: SpotConditional, { account, intent }: Pick<PreparedVenueAction, 'account' | 'intent'>): boolean =>
  row.status === 'firing' &&
  account.venueId === row.venueId &&
  account.owner.toLowerCase() === row.owner.toLowerCase() &&
  account.subAccount === null &&
  intent.kind === 'place_order' &&
  intent.side === 'sell' &&
  intent.symbol === row.symbol &&
  (row.limitPrice === null ? spotKeys.saleNumber(row, intent.clientOrderKey) !== null : intent.clientOrderKey === spotKeys.fire(row)) &&
  intent.amount <= (row.exitQuantity ?? row.quantity) &&
  !intent.trigger &&
  (row.limitPrice === null ? intent.type === 'market' : intent.type === 'limit' && intent.price === row.limitPrice);
