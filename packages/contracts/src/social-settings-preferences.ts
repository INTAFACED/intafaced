import { z } from 'zod';

export const SOCIAL_SETTINGS_NAMESPACE = 'social.settings' as const;

export const socialSettingsValueSchema = z.object({ joined: z.boolean().optional(), privateProfile: z.boolean().optional() }).strict();
export type SocialSettingsValue = z.infer<typeof socialSettingsValueSchema>;

export const socialSettingsPreferenceSchema = z
  .object({ namespace: z.literal(SOCIAL_SETTINGS_NAMESPACE), version: z.number().int(), value: socialSettingsValueSchema.nullable() })
  .strict();
export type SocialSettingsPreference = z.infer<typeof socialSettingsPreferenceSchema>;

export function socialSettingsRequestId(userId: string, ifVersion: number, value: SocialSettingsValue): string {
  return `social-settings:${userId.toLowerCase()}:${ifVersion}:${value.joined === true ? 'j' : '-'}${value.privateProfile === true ? 'p' : '-'}`;
}
