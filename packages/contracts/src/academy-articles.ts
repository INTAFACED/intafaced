import { z } from 'zod';

export const ACADEMY_RESERVED_TAB_SLUGS = ['learning', 'certificates', 'rooms', 'videos', 'programmes', 'progress'] as const;
export const ACADEMY_SLUG_RESERVED_CODE = 'academy.slug_reserved' as const;

export function academySlugIsReserved(slug: string): boolean {
  return (ACADEMY_RESERVED_TAB_SLUGS as readonly string[]).includes(slug.trim().toLowerCase());
}

export const academyRelatedInputSchema = z
  .object({ slug: z.string().min(1).max(120), limit: z.number().int().positive().safe().optional() })
  .strict();
export type AcademyRelatedInput = z.infer<typeof academyRelatedInputSchema>;
