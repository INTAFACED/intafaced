/**
 * The account's Social settings (`social.settings`): joined, and a private profile. The shape lives in
 * `@intafaced/contracts/social-settings-preferences` so the customer app and this door check the same record. A view setting
 * only: nothing here is read by an authorisation or a money path.
 */
import {
  SOCIAL_SETTINGS_NAMESPACE,
  socialSettingsValueSchema,
  type SocialSettingsValue,
} from '@intafaced/contracts/social-settings-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { SOCIAL_SETTINGS_NAMESPACE };
export type { SocialSettingsValue };

/** Strict: an unknown field or a wrong type is refused, never trimmed or guessed. */
export function parseSocialSettings(value: unknown): SocialSettingsValue {
  const parsed = socialSettingsValueSchema.safeParse(value);
  if (!parsed.success) throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  return parsed.data;
}
