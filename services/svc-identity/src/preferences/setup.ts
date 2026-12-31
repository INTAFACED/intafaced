import { setupTooLarge, setupValueSchema, type SetupValue } from '@intafaced/contracts/setup-preferences';
import { PREFERENCES_VALUE_INVALID } from './preference-codes.js';

/** What a person arranged for themselves. What a part holds is for the app alone: nothing here reads it, so nothing here may act on it. */
export function parseSetup(value: unknown): SetupValue {
  const parsed = setupValueSchema.safeParse(value);
  if (!parsed.success || setupTooLarge(parsed.data)) {
    throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  }
  return parsed.data;
}
