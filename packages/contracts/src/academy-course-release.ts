import { z } from 'zod';

export const ACADEMY_COURSE_PACING = ['self_paced', 'instructor_paced'] as const;
export type AcademyCoursePacing = (typeof ACADEMY_COURSE_PACING)[number];
export const ACADEMY_RELEASE_MAX_DAYS = 365;

const isoInstant = z.string().datetime({ offset: true });

export const academySectionReleaseRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('at'), at: isoInstant }).strict(),
  z.object({ kind: z.literal('after_enrolment'), days: z.number().int().min(1).max(ACADEMY_RELEASE_MAX_DAYS) }).strict(),
]);
export type AcademySectionReleaseRule = z.infer<typeof academySectionReleaseRuleSchema>;

export const academyCourseReleaseSchema = z.object({
  courseId: z.string().guid(),
  pacing: z.enum(ACADEMY_COURSE_PACING).nullable(),
  pacingLocked: z.boolean(),
  pacingSetBy: z.string().guid().nullable(),
  pacingSetAt: isoInstant.nullable(),
  sections: z.array(
    z.object({
      sectionId: z.string().guid(),
      title: z.string().min(1),
      rule: academySectionReleaseRuleSchema.nullable(),
      setBy: z.string().guid().nullable(),
      setAt: isoInstant.nullable(),
      reason: z.string().nullable(),
    }),
  ),
});
export type AcademyCourseRelease = z.infer<typeof academyCourseReleaseSchema>;

export const academyCourseReleaseInputSchema = z.object({ courseId: z.string().guid() }).strict();

export const academySetSectionReleaseInputSchema = z
  .object({
    courseId: z.string().guid(),
    sectionId: z.string().guid(),
    rule: academySectionReleaseRuleSchema.nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySetSectionReleaseInput = z.infer<typeof academySetSectionReleaseInputSchema>;

export const academySetCoursePacingInputSchema = z
  .object({
    courseId: z.string().guid(),
    pacing: z.enum(ACADEMY_COURSE_PACING),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySetCoursePacingInput = z.infer<typeof academySetCoursePacingInputSchema>;
