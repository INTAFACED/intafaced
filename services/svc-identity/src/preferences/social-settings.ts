import {
  SOCIAL_SETTINGS_NAMESPACE,
  socialSettingsValueSchema,
  type SocialSettingsValue,
} from '@intafaced/contracts/social-settings-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { SOCIAL_SETTINGS_NAMESPACE };
export type { SocialSettingsValue };

export function parseSocialSettings(value: unknown): SocialSettingsValue {
  const parsed = socialSettingsValueSchema.safeParse(value);
  if (!parsed.success) throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  return parsed.data;
}
