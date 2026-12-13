import { z } from 'zod';

export const MERCHANT_DESCRIPTOR_INVALID = 'merchant.descriptor_invalid' as const;
export const MERCHANT_DESCRIPTOR_MIN_LENGTH = 5;
export const MERCHANT_DESCRIPTOR_MAX_LENGTH = 22;

export type MerchantDescriptorProblem = 'too_short' | 'too_long' | 'banned_character' | 'no_letter' | 'edge_whitespace';

const ALLOWED = /^[A-Za-z0-9 .,\-&]*$/;

export function merchantDescriptorProblem(value: string): MerchantDescriptorProblem | null {
  if (value !== value.trim()) return 'edge_whitespace';
  if (value.length < MERCHANT_DESCRIPTOR_MIN_LENGTH) return 'too_short';
  if (value.length > MERCHANT_DESCRIPTOR_MAX_LENGTH) return 'too_long';
  if (!ALLOWED.test(value)) return 'banned_character';
  if (!/[A-Za-z]/.test(value)) return 'no_letter';
  return null;
}

export const merchantStatementDescriptorSchema = z.string().superRefine((value, ctx) => {
  const problem = merchantDescriptorProblem(value);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: MERCHANT_DESCRIPTOR_INVALID, params: { problem } });
});
