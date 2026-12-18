import { z } from 'zod';
import { kybCountrySchema, kybEntityTypeSchema } from './kyb-entity-types.js';
import { payMerchantIdSchema } from './merchant-control.js';

export const KYB_APPLICATION_SECTIONS = ['company_details', 'people', 'owners', 'documents', 'questionnaires'] as const;
export const kybApplicationSectionSchema = z.enum(KYB_APPLICATION_SECTIONS);
export type KybApplicationSection = z.infer<typeof kybApplicationSectionSchema>;

export const kybApplicationSectionStateSchema = z.enum(['empty', 'draft', 'complete']);
export const kybApplicationStateSchema = z.enum(['draft', 'submitted']);

const answerKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const answerSchema = z.union([z.string().max(2000), z.boolean(), z.array(z.string().max(500)).max(50)]);

export const kybApplicationSectionDataSchema = z
  .record(answerKeySchema, answerSchema)
  .refine((data) => Object.keys(data).length <= 100, { message: 'a section holds at most 100 fields' });
export type KybApplicationSectionData = z.infer<typeof kybApplicationSectionDataSchema>;

export const kybApplicationSectionViewSchema = z
  .object({
    section: kybApplicationSectionSchema,
    state: kybApplicationSectionStateSchema,
    version: z.number().int().min(0),
    required: z.boolean(),
    data: kybApplicationSectionDataSchema,
    updatedAt: z.string().nullable(),
  })
  .strict();

export const kybApplicationViewSchema = z
  .object({
    applicationId: z.string().guid(),
    merchantId: payMerchantIdSchema,
    entityType: kybEntityTypeSchema,
    country: kybCountrySchema,
    state: kybApplicationStateSchema,
    sections: z.array(kybApplicationSectionViewSchema),
    missing: z.array(kybApplicationSectionSchema),
    kybRef: z.string().nullable(),
    submittedAt: z.string().nullable(),
    startedAt: z.string(),
    dueAt: z.string().nullable(),
  })
  .strict();
export type KybApplicationView = z.infer<typeof kybApplicationViewSchema>;

export const kybApplicationStartInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    entityType: kybEntityTypeSchema,
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/)
      .transform((c) => c.toUpperCase()),
  })
  .strict();

export const kybApplicationCurrentInputSchema = z.object({ merchantId: payMerchantIdSchema }).strict();

export const kybApplicationSaveSectionInputSchema = z
  .object({
    applicationId: z.string().guid(),
    section: kybApplicationSectionSchema,
    expectedVersion: z.number().int().min(0),
    complete: z.boolean(),
    data: kybApplicationSectionDataSchema,
  })
  .strict();

export const kybApplicationChangeTypeInputSchema = z
  .object({
    applicationId: z.string().guid(),
    entityType: kybEntityTypeSchema,
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/)
      .transform((c) => c.toUpperCase()),
  })
  .strict();

export const kybApplicationRestartInputSchema = z.object({ applicationId: z.string().guid(), confirm: z.literal(true) }).strict();

export const kybApplicationSubmitInputSchema = z.object({ applicationId: z.string().guid() }).strict();
