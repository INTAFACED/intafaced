/**
 * The account's Social settings (`social.settings`): whether the person has joined Social, and whether their social profile
 * is private (intafaced issue 14388). The desk's Social widget shows its join state until `joined` is true, and the settings
 * dialog's Social pages (Privacy, Account) set both.
 *
 * Stored through the identity preferences door (`preferences.get` / `preferences.set`, compare-and-set on `version`). A view
 * record only: it never moves money and is never read by an authorisation. A missing field means the person has not chosen:
 * not joined, profile not private. An unknown field is refused.
 */
import { z } from 'zod';

export const SOCIAL_SETTINGS_NAMESPACE = 'social.settings' as const;

export const socialSettingsValueSchema = z.object({ joined: z.boolean().optional(), privateProfile: z.boolean().optional() }).strict();
export type SocialSettingsValue = z.infer<typeof socialSettingsValueSchema>;

export const socialSettingsPreferenceSchema = z
  .object({ namespace: z.literal(SOCIAL_SETTINGS_NAMESPACE), version: z.number().int(), value: socialSettingsValueSchema.nullable() })
  .strict();
export type SocialSettingsPreference = z.infer<typeof socialSettingsPreferenceSchema>;

/** The client request id of a write: a business key per (person, version read, value written), never random. */
export function socialSettingsRequestId(userId: string, ifVersion: number, value: SocialSettingsValue): string {
  return `social-settings:${userId.toLowerCase()}:${ifVersion}:${value.joined === true ? 'j' : '-'}${value.privateProfile === true ? 'p' : '-'}`;
}
