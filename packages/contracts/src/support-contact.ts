import { z } from 'zod';

export const SUPPORT_CONTACT_ERROR_CODES = ['support.contact_setting_invalid', 'support.contact_revision_stale'] as const;
export type SupportContactErrorCode = (typeof SUPPORT_CONTACT_ERROR_CODES)[number];

export const SUPPORT_CONTACT_SETTINGS = ['email', 'phone', 'chatHours', 'replyTime'] as const;
export type SupportContactSetting = (typeof SUPPORT_CONTACT_SETTINGS)[number];

export const SUPPORT_CONTACT_EMAIL_MAX = 254;
export const SUPPORT_CONTACT_PHONE_MAX = 32;
export const SUPPORT_CONTACT_HOURS_MAX = 120;
export const SUPPORT_CONTACT_REPLY_MAX = 80;
export const SUPPORT_CONTACT_REASON_MAX = 500;

const EMAIL_LOCAL = /^[A-Za-z0-9]+(?:[._+-][A-Za-z0-9]+)*$/;
const EMAIL_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const PHONE = /^\+?[0-9 ()\-.]+$/;
const HOURS_FORBIDDEN = /[\p{C}\u2028\u2029<>]/u;

function emailProblem(text: string): string | null {
  if (text.length > SUPPORT_CONTACT_EMAIL_MAX) return 'too_long';
  const at = text.indexOf('@');
  if (at < 1 || at !== text.lastIndexOf('@')) return 'not_an_address';
  const labels = text.slice(at + 1).split('.');
  const ok =
    EMAIL_LOCAL.test(text.slice(0, at)) &&
    labels.length >= 2 &&
    labels.every((label) => label.length <= 63 && EMAIL_LABEL.test(label)) &&
    /^[A-Za-z]{2,}$/.test(labels[labels.length - 1] ?? '');
  return ok ? null : 'not_an_address';
}

export function supportContactProblem(setting: SupportContactSetting, value: string): string | null {
  const text = value.trim();
  if (text === '') return 'empty';
  switch (setting) {
    case 'email':
      return emailProblem(text);
    case 'phone': {
      if (text.length > SUPPORT_CONTACT_PHONE_MAX) return 'too_long';
      if (!PHONE.test(text)) return 'not_a_number';
      return text.replace(/\D/g, '').length >= 5 ? null : 'not_a_number';
    }
    case 'chatHours':
      if (text.length > SUPPORT_CONTACT_HOURS_MAX) return 'too_long';
      return HOURS_FORBIDDEN.test(text) ? 'not_text' : null;
    case 'replyTime':
      if (text.length > SUPPORT_CONTACT_REPLY_MAX) return 'too_long';
      return HOURS_FORBIDDEN.test(text) ? 'not_text' : null;
  }
}

const channel = z.string().min(1).nullable();

export const supportContactChannelsSchema = z
  .object({
    email: channel,
    phone: channel,
    chatHours: channel,
    replyTime: channel,
    revision: z.number().int().min(0),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();
export type SupportContactChannels = z.infer<typeof supportContactChannelsSchema>;

const settable = (setting: SupportContactSetting) =>
  z
    .string()
    .trim()
    .nullable()
    .refine((value) => value === null || supportContactProblem(setting, value) === null, { message: 'support.contact_setting_invalid' });

export const supportContactSetInputSchema = z
  .object({
    email: settable('email').optional(),
    phone: settable('phone').optional(),
    chatHours: settable('chatHours').optional(),
    replyTime: settable('replyTime').optional(),
    expectedRevision: z.number().int().min(0).max(2_147_483_646),
    reason: z.string().trim().min(1).max(SUPPORT_CONTACT_REASON_MAX),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  })
  .strict()
  .refine((input) => SUPPORT_CONTACT_SETTINGS.some((setting) => input[setting] !== undefined), {
    message: 'support.contact_setting_invalid',
  });
export type SupportContactSetInput = z.infer<typeof supportContactSetInputSchema>;

export function supportContactSetKey(expectedRevision: number): string {
  return `support.contact:r${expectedRevision}`;
}
