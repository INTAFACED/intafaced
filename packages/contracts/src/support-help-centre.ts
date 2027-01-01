import { z } from 'zod';

export const SUPPORT_HELP_CENTRE_SETTING_INVALID = 'support.help_centre_setting_invalid';

export const SUPPORT_HELP_CENTRE_NAME_MAX = 80;

const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/;
const NAME_FORBIDDEN = /[\p{C}\u2028\u2029<>]/u;

export function supportHelpCentreNameProblem(value: string): string | null {
  const text = value.trim();
  if (text === '') return 'empty';
  if (text.length > SUPPORT_HELP_CENTRE_NAME_MAX) return 'too_long';
  return NAME_FORBIDDEN.test(text) ? 'not_text' : null;
}

const nameField = z
  .string()
  .trim()
  .nullable()
  .refine((value) => value === null || supportHelpCentreNameProblem(value) === null, { message: SUPPORT_HELP_CENTRE_SETTING_INVALID });
