import { HOME_TILES_NAMESPACE, homeTilesValueSchema, type HomeTilesValue } from '@intafaced/contracts/home-tiles-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { HOME_TILES_NAMESPACE };
export type { HomeTilesValue };

export function parseHomeTiles(value: unknown): HomeTilesValue {
  const parsed = homeTilesValueSchema.safeParse(value);
  if (!parsed.success) {
    const error = new Error(PREFERENCES_VALUE_INVALID);
    (error as Error & { code: string }).code = PREFERENCES_VALUE_INVALID;
    throw error;
  }
  return parsed.data;
}
