import { z } from 'zod';

export const SUPPORT_MACRO_ERROR_CODES = [
  'support.macro_placeholder_unknown',
  'support.macro_placeholder_blank',
  'support.shortcode_taken',
  'support.shortcode_rule_unset',
  'support.shortcode_too_short',
  'support.macro_revision_stale',
  'support.macro_not_found',
  'support.not_lead',
] as const;
export type SupportMacroErrorCode = (typeof SUPPORT_MACRO_ERROR_CODES)[number];

export const SUPPORT_MACRO_PLACEHOLDERS = ['requester.name', 'ticket.id', 'agent.name'] as const;
export type SupportMacroPlaceholder = (typeof SUPPORT_MACRO_PLACEHOLDERS)[number];

const PLACEHOLDER_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;

export function supportMacroPlaceholders(body: string): string[] {
  return [...new Set([...body.matchAll(PLACEHOLDER_RE)].map((m) => m[1]!))];
}

export function supportMacroUnknownPlaceholders(body: string): string[] {
  return supportMacroPlaceholders(body).filter((name) => !(SUPPORT_MACRO_PLACEHOLDERS as readonly string[]).includes(name));
}

export function supportMacroUnfilled(text: string): SupportMacroPlaceholder[] {
  return supportMacroPlaceholders(text).filter((name): name is SupportMacroPlaceholder =>
    (SUPPORT_MACRO_PLACEHOLDERS as readonly string[]).includes(name),
  );
}

export function fillSupportMacro(body: string, values: Readonly<Record<SupportMacroPlaceholder, string | null>>): string {
  return body.replace(PLACEHOLDER_RE, (whole, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, name)) return whole;
    const value = values[name as SupportMacroPlaceholder];
    return value === null || value.trim() === '' ? whole : value;
  });
}

export const SUPPORT_MACRO_BODY_MAX = 5_000;
export const SUPPORT_SIGNATURE_MAX = 500;
export const SUPPORT_PUBLIC_NAME_MAX = 40;
export const supportRequestTeamSchema = z.array(
  z.object({ id: z.string().guid(), name: z.string().min(1).max(SUPPORT_PUBLIC_NAME_MAX) }).strict(),
);
const PUBLIC_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N} .'’-]*[\p{L}\p{M}\p{N}.])?$/u;
export const SUPPORT_SHORTCODE_MAX = 40;

const title = z.string().trim().min(1).max(80);
const shortcode = z.string().trim().min(1).max(SUPPORT_SHORTCODE_MAX).regex(/^\S+$/u);

export const supportMacroSchema = z.object({
  id: z.string().guid(),
  title,
  shortcode,
  folder: title.nullable(),
  body: z.string().min(1).max(SUPPORT_MACRO_BODY_MAX),
  revision: z.number().int().positive(),
  updatedBy: z.string().min(1),
  updatedAt: z.string().datetime(),
});
export type SupportMacro = z.infer<typeof supportMacroSchema>;

export const supportMacroListSchema = z.object({ macros: z.array(supportMacroSchema) });
export type SupportMacroList = z.infer<typeof supportMacroListSchema>;

export const supportMacroSaveInputSchema = z.object({
  macroId: z.string().guid().optional(),
  title,
  shortcode,
  folder: title.nullable(),
  body: z.string().min(1).max(SUPPORT_MACRO_BODY_MAX),
  expectedRevision: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(500),
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
});
export type SupportMacroSaveInput = z.infer<typeof supportMacroSaveInputSchema>;

export const supportMacroApplyInputSchema = z.object({ ticketId: z.string().guid(), macroId: z.string().guid() });

export const supportMacroAppliedSchema = z.object({
  macroId: z.string().guid(),
  revision: z.number().int().positive(),
  text: z.string().min(1),
  unfilled: z.array(z.enum(SUPPORT_MACRO_PLACEHOLDERS)),
});
export type SupportMacroApplied = z.infer<typeof supportMacroAppliedSchema>;

export const supportSignatureSchema = z.object({
  signature: z.string().min(1).max(SUPPORT_SIGNATURE_MAX).nullable(),
  publicName: z.string().min(1).max(SUPPORT_PUBLIC_NAME_MAX).nullable().default(null),
  revision: z.number().int().nonnegative(),
});
export type SupportSignature = z.infer<typeof supportSignatureSchema>;

export const supportSignatureSetInputSchema = z.object({
  signature: z.string().trim().min(1).max(SUPPORT_SIGNATURE_MAX),
  publicName: z.string().min(1).max(SUPPORT_PUBLIC_NAME_MAX).regex(PUBLIC_NAME).nullable().optional(),
  expectedRevision: z.number().int().nonnegative(),
});
export type SupportSignatureSetInput = z.infer<typeof supportSignatureSetInputSchema>;
