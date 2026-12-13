import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const BUSINESS_BOOK_FORMATS = ['csv', 'mt940', 'camt053', 'qif'] as const;
export type BusinessBookFormat = (typeof BUSINESS_BOOK_FORMATS)[number];

const signed = z.string().regex(/^-?\d+(\.\d{1,18})?$/);
const iso = z.string().datetime();

export const businessAccountingConnectionSchema = z.object({
  status: z.literal('switched_off'),
  needs: z.literal('vendor.accounting'),
  requestedBy: z.string(),
  requestedAt: iso,
  attempts: z.number().int().positive(),
});

export const businessCodingRuleSchema = z.object({
  id: z.string().guid(),
  payeeContains: z.string(),
  category: z.string(),
  glCode: z.string().nullable(),
  createdAt: iso,
});

export const businessBookLineSchema = z.object({
  id: z.string(),
  bookedAt: iso,
  amount: signed,
  payee: z.string(),
  partnerKey: z.string(),
  category: z.string().nullable(),
  glCode: z.string().nullable(),
  codedBy: z.enum(['rule', 'person']).nullable(),
  ruleId: z.string().nullable(),
});

export const businessBooksOverviewSchema = z.object({
  account: z.object({ id: z.string().guid(), name: z.string(), assetId: assetIdSchema }),
  permissions: z.array(z.string()),
  connection: businessAccountingConnectionSchema.nullable(),
  rules: z.array(businessCodingRuleSchema),
  partnerLabel: z.string().nullable(),
  historyRules: z.object({ label: z.string(), historyDays: z.number().int(), scaAfterDays: z.number().int() }).nullable(),
});

export const businessBookStatementSchema = z.object({
  format: z.enum(BUSINESS_BOOK_FORMATS),
  fileName: z.string(),
  contentType: z.string(),
  bodyBase64: z.string(),
  sha256: z.string(),
  opening: signed,
  closing: signed,
  lineCount: z.number().int().nonnegative(),
  partner: z.object({ label: z.string(), closing: signed, lines: z.number().int().nonnegative(), asOf: iso }),
});

export const businessBookLinesSchema = z.object({ items: z.array(businessBookLineSchema) });
export const businessBookRuleMatchesSchema = z.object({ matches: z.array(businessBookLineSchema) });

export type BusinessBookLine = z.infer<typeof businessBookLineSchema>;
export type BusinessCodingRule = z.infer<typeof businessCodingRuleSchema>;
export type BusinessBooksOverview = z.infer<typeof businessBooksOverviewSchema>;
export type BusinessBookStatement = z.infer<typeof businessBookStatementSchema>;
