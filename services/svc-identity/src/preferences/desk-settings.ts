import { DESK_SETTINGS_NAMESPACE, deskSettingsValueSchema, type DeskSettingsValue } from '@intafaced/contracts/desk-settings-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { DESK_SETTINGS_NAMESPACE };
export type { DeskSettingsValue };

export function parseDeskSettings(value: unknown): DeskSettingsValue {
  const parsed = deskSettingsValueSchema.safeParse(value);
  if (!parsed.success) throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  return parsed.data;
}
