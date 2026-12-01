/**
 * The account's desk settings (`trade.desk.settings`): order defaults per market kind and the desk's chart settings.
 * The shape lives in `@intafaced/contracts/desk-settings-preferences` so the customer app and this door check the same record.
 * A view setting only: nothing here is read by an authorisation or a money path, and no order is placed from it.
 */
import { DESK_SETTINGS_NAMESPACE, deskSettingsValueSchema, type DeskSettingsValue } from '@intafaced/contracts/desk-settings-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { DESK_SETTINGS_NAMESPACE };
export type { DeskSettingsValue };

/** Strict: an unknown field, a wrong type or a value outside its list is refused, never trimmed or guessed. */
export function parseDeskSettings(value: unknown): DeskSettingsValue {
  const parsed = deskSettingsValueSchema.safeParse(value);
  if (!parsed.success) {
    const error = new Error(PREFERENCES_VALUE_INVALID);
    (error as Error & { code: string }).code = PREFERENCES_VALUE_INVALID;
    throw error;
  }
  return parsed.data;
}
