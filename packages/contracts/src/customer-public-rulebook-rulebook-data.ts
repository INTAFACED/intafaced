/**
 * What the customer app's `features/public/rulebook/rulebook-data.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const sectionSchema = z.object({ id: z.string().min(1), title: z.string().min(1), body: z.string() });
export const upcomingSchema = z.object({ version: z.string().min(1), effectiveAt: z.string().min(1) });
export const rulebookCurrentSchema = z.union([
  z.object({
    published: z.literal(true),
    version: z.string().min(1),
    effectiveAt: z.string().min(1),
    publishedAt: z.string().min(1),
    sections: z.array(sectionSchema).min(1),
    upcoming: z.array(upcomingSchema),
  }),
  z.object({
    published: z.literal(false),
    version: z.null(),
    rejected: z.object({ code: z.string() }),
    upcoming: z.array(upcomingSchema),
  }),
]);
export const rulebookHistorySchema = z.object({
  current: z.string().nullable(),
  versions: z.array(
    z.object({
      version: z.string().min(1),
      status: z.enum(['current', 'upcoming', 'superseded']),
      effectiveAt: z.string().min(1),
      publishedAt: z.string().min(1),
      supersedes: z.string().nullable(),
      changedSections: z.array(z.string()),
      sections: z.array(sectionSchema),
    }),
  ),
});
