import { FAVORITES_NAMESPACE, favoritesValueSchema, type FavoritesValue } from '@intafaced/contracts/favorites-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { FAVORITES_NAMESPACE };
export type { FavoritesValue };

export function parseFavorites(value: unknown): FavoritesValue {
  const parsed = favoritesValueSchema.safeParse(value);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length)
    throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  return parsed.data;
}
