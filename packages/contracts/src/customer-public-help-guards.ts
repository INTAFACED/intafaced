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
    title: z.string().min(1).optional(),
    body: z.string().min(1).optional(),
    language: z.string().min(2).optional(),
    sectionId: z.string().min(1).optional(),
    updatedAt: z.string().datetime().optional(),
  })
  .refine((article) => article.published !== false);
