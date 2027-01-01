import { z } from 'zod';

export const SUPPORT_FIELD_LABEL_MAX = 120;
export const SUPPORT_FIELD_TEXT_MAX = 2000;

const slug = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
const label = z.string().trim().min(1).max(SUPPORT_FIELD_LABEL_MAX);

export const supportFieldValueSchema = z.union([z.string().max(SUPPORT_FIELD_TEXT_MAX), z.boolean()]);

export const supportCreateFormSchema = z.object({
  formId: slug,
  values: z.record(slug, supportFieldValueSchema),
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^-?\d{1,18}(?:\.\d{1,18})?$/;
