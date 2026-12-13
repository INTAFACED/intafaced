import { z } from 'zod';

export const ACADEMY_ITEM_PREREQUISITES_MAX = 20;

const isoInstant = z.string().datetime({ offset: true });

export const academyCourseItemRulesSchema = z.object({
  courseId: z.string().guid(),
  items: z.array(
    z.object({
      itemId: z.string().guid(),
      title: z.string().min(1),
      kind: z.enum(['assignment', 'quiz']),
      dueAt: isoInstant.nullable(),
      prerequisites: z.array(z.string().guid()),
      setBy: z.string().guid().nullable(),
      setAt: isoInstant.nullable(),
      reason: z.string().nullable(),
    }),
  ),
  extensions: z.array(
    z.object({
      itemId: z.string().guid(),
      userId: z.string().guid(),
      dueAt: isoInstant,
      reason: z.string().min(1),
      grantedBy: z.string().guid(),
      grantedAt: isoInstant,
    }),
  ),
});
export type AcademyCourseItemRules = z.infer<typeof academyCourseItemRulesSchema>;

export const academyCourseItemRulesInputSchema = z.object({ courseId: z.string().guid() }).strict();

export const academySetCourseItemPrerequisitesInputSchema = z
  .object({
    courseId: z.string().guid(),
    itemId: z.string().guid(),
    prerequisiteIds: z.array(z.string().guid()).max(ACADEMY_ITEM_PREREQUISITES_MAX),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySetCourseItemPrerequisitesInput = z.infer<typeof academySetCourseItemPrerequisitesInputSchema>;

export const academyGrantCourseExtensionInputSchema = z
  .object({
    courseId: z.string().guid(),
    itemId: z.string().guid(),
    userId: z.string().guid(),
    dueAt: isoInstant,
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademyGrantCourseExtensionInput = z.infer<typeof academyGrantCourseExtensionInputSchema>;
