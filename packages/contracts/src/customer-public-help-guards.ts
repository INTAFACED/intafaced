/**
 * What the customer app's `features/public/help-guards.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const generation = z.number().int().positive().safe();
export const helpArticle = z
  .object({
    id: z
      .string()
      .min(1)
      .max(200)
      .refine((value) => Boolean(value.trim())),
    titleKey: z.string().min(1),
    bodyKey: z.string().min(1),
    published: z.boolean().optional(),
    version: generation.optional(),
    revision: generation.optional(),
    /** Text typed in the desk (SP-kb-01), shown as text. A catalogue-keyed answer has none. */
    title: z.string().min(1).optional(),
    body: z.string().min(1).optional(),
    language: z.string().min(2).optional(),
    sectionId: z.string().min(1).optional(),
  })
  .refine((article) => article.published !== false);
