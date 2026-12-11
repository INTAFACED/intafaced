/**
 * The account's favourite markets (`trade.favorites`). The shape lives in `@intafaced/contracts/favorites-preferences` so the
 * customer app and this door check the same record. A view setting only: nothing here is read by an authorisation or a
 * money path.
 */
import { FAVORITES_NAMESPACE, favoritesValueSchema, type FavoritesValue } from '@intafaced/contracts/favorites-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { FAVORITES_NAMESPACE };
export type { FavoritesValue };

/** Strict: a symbol of the wrong shape, a repeat or too many are refused, never trimmed or guessed. */
export function parseFavorites(value: unknown): FavoritesValue {
  const parsed = favoritesValueSchema.safeParse(value);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length)
    throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  return parsed.data;
}
