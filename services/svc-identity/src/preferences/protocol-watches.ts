import {
  ADDRESS_WATCHES_NAMESPACE,
  addressWatchesValueSchema,
  TOKEN_WATCHLIST_NAMESPACE,
  tokenWatchlistValueSchema,
  type AddressWatchesValue,
  type TokenWatchlistValue,
} from '@intafaced/contracts/protocol-watch-preferences';
import type { ZodType } from 'zod';
import { PREFERENCES_VALUE_INVALID } from './preference-codes.js';

export { ADDRESS_WATCHES_NAMESPACE, TOKEN_WATCHLIST_NAMESPACE };
export type { AddressWatchesValue, TokenWatchlistValue };

function strict<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const error = new Error(PREFERENCES_VALUE_INVALID);
    (error as Error & { code: string }).code = PREFERENCES_VALUE_INVALID;
    throw error;
  }
  return parsed.data;
}

export const parseTokenWatchlist = (value: unknown): TokenWatchlistValue => strict(tokenWatchlistValueSchema, value);
export const parseAddressWatches = (value: unknown): AddressWatchesValue => strict(addressWatchesValueSchema, value);
