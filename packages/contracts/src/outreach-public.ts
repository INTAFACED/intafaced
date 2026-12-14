import { z } from 'zod';

export const OUTREACH_PUBLIC_ERROR_CODES = ['ops.public_setting_invalid', 'ops.public_settings_revision_stale'] as const;
export type OutreachPublicErrorCode = (typeof OUTREACH_PUBLIC_ERROR_CODES)[number];

export const OUTREACH_PUBLIC_SETTINGS = ['joinUrl', 'partnerTerms', 'appStoreUrl'] as const;
export type OutreachPublicSetting = (typeof OUTREACH_PUBLIC_SETTINGS)[number];

export const OUTREACH_JOIN_URL_MAX = 300;
export const OUTREACH_APP_STORE_URL_MAX = 300;
export const OUTREACH_PARTNER_TERMS_MAX = 20_000;
export const OUTREACH_PUBLIC_REASON_MAX = 500;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const TERMS_FORBIDDEN = /[\p{Cc}\p{Co}\p{Cn}\p{Cs}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;

export function outreachPublicProblem(setting: OutreachPublicSetting, value: string): string | null {
  const text = value.trim();
  if (text === '') return 'empty';
  if (setting === 'partnerTerms') {
    if (text.length > OUTREACH_PARTNER_TERMS_MAX) return 'too_long';
    return TERMS_FORBIDDEN.test(text.replace(/[\r\n\t]/g, '')) ? 'not_text' : null;
  }
  if (setting === 'appStoreUrl') {
    if (text.length > OUTREACH_APP_STORE_URL_MAX) return 'too_long';
    let link: URL;
    try {
      link = new URL(text);
    } catch {
      return 'not_a_link';
    }
    if (link.username || link.password || !link.hostname) return 'not_a_link';
    return link.protocol === 'https:' ? null : 'not_https';
  }
  if (text.length > OUTREACH_JOIN_URL_MAX) return 'too_long';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return 'not_an_origin';
  }
  if (url.username || url.password) return 'not_an_origin';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) return 'not_https';
  return url.pathname === '/' && !url.search && !url.hash && !text.endsWith('?') && !text.endsWith('#') ? null : 'not_an_origin';
}

const value = z.string().min(1).nullable();

export const outreachPublicSettingsSchema = z
  .object({
    joinUrl: value,
    partnerTerms: value,
    appStoreUrl: value,
    revision: z.number().int().min(0),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();
export type OutreachPublicSettings = z.infer<typeof outreachPublicSettingsSchema>;

const settable = (setting: OutreachPublicSetting) =>
  z
    .string()
    .trim()
    .nullable()
    .refine((input) => input === null || outreachPublicProblem(setting, input) === null, { message: 'ops.public_setting_invalid' })
    .transform((input) => (input !== null && setting === 'joinUrl' ? new URL(input).origin : input));

export const outreachPublicSettingsSetInputSchema = z
  .object({
    joinUrl: settable('joinUrl').optional(),
    partnerTerms: settable('partnerTerms').optional(),
    appStoreUrl: settable('appStoreUrl').optional(),
    expectedRevision: z.number().int().min(0).max(2_147_483_646),
    reason: z.string().trim().min(1).max(OUTREACH_PUBLIC_REASON_MAX),
  })
  .strict()
  .refine((input) => OUTREACH_PUBLIC_SETTINGS.some((setting) => input[setting] !== undefined), {
    message: 'ops.public_setting_invalid',
  });
export type OutreachPublicSettingsSetInput = z.infer<typeof outreachPublicSettingsSetInputSchema>;

export function outreachPublicSetKey(expectedRevision: number): string {
  return `ops.public_settings:r${expectedRevision}`;
}
