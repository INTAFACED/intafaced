import { z } from 'zod';
export const SUPPORT_FIELD_TEXT_MAX = 2000;

const slug = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);

export const supportFieldValueSchema = z.union([z.string().max(SUPPORT_FIELD_TEXT_MAX), z.boolean()]);

export const supportCreateFormSchema = z.object({
  formId: slug,
  values: z.record(slug, supportFieldValueSchema),
});
