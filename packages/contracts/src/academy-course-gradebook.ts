import { z } from 'zod';

export const ACADEMY_GRADE_TYPES_MAX = 10;

export const ACADEMY_GRADE_WEIGHT = /^(?:0\.(?:[1-9]\d{0,3}|0[1-9]\d{0,2}|00[1-9]\d?|000[1-9])|1(?:\.0{1,4})?)$/;
const isoInstant = z.string().datetime({ offset: true });

export const academyGradeTypeSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    weight: z.string().regex(ACADEMY_GRADE_WEIGHT),
    dropLowest: z.number().int().min(0).max(20),
    itemIds: z.array(z.string().guid()).min(1).max(100),
  })
  .strict();
export type AcademyGradeType = z.infer<typeof academyGradeTypeSchema>;

export const academySaveGradingPolicyInputSchema = z
  .object({
    courseId: z.string().guid(),
    revision: z.number().int().min(0),
    types: z.array(academyGradeTypeSchema).min(1).max(ACADEMY_GRADE_TYPES_MAX),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySaveGradingPolicyInput = z.infer<typeof academySaveGradingPolicyInputSchema>;

export const ACADEMY_LATE_GRACE_HOURS = /^(?:0|[1-9]\d{0,3})(?:\.\d{1,2})?$/;
export const academyLatePolicySchema = z
  .object({
    graceHours: z.string().regex(ACADEMY_LATE_GRACE_HOURS),
    deductionPerDay: z.string().regex(ACADEMY_GRADE_WEIGHT),
  })
  .strict();
export type AcademyLatePolicy = z.infer<typeof academyLatePolicySchema>;

export const academySaveLatePolicyInputSchema = z
  .object({
    courseId: z.string().guid(),
    revision: z.number().int().min(0),
    policy: academyLatePolicySchema.nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySaveLatePolicyInput = z.infer<typeof academySaveLatePolicyInputSchema>;

export const academyCourseGradebookInputSchema = z.object({ courseId: z.string().guid() }).strict();

const fraction = z.string().regex(/^(?:0|1|0\.\d{1,18}|1\.0{1,18})$/);

export const academyCourseGradebookSchema = z.object({
  courseId: z.string().guid(),
  policy: z
    .object({
      revision: z.number().int().positive(),
      types: z.array(academyGradeTypeSchema),
      setBy: z.string().guid(),
      setAt: isoInstant,
      reason: z.string(),
    })
    .nullable(),
  latePolicy: z
    .object({
      revision: z.number().int().positive(),
      policy: academyLatePolicySchema.nullable(),
      setBy: z.string().guid(),
      setAt: isoInstant,
      reason: z.string(),
    })
    .nullable(),
  items: z.array(z.object({ itemId: z.string().guid(), title: z.string().min(1), kind: z.enum(['assignment', 'quiz']) })),
  learners: z.array(
    z.object({
      userId: z.string().guid(),
      items: z.array(
        z.object({
          itemId: z.string().guid(),
          state: z.enum(['graded', 'pending', 'not_attempted']),
          score: fraction.nullable(),
          entered: fraction.nullable(),
        }),
      ),
      types: z.array(
        z.object({
          name: z.string(),
          average: fraction.nullable(),
          counted: z.array(z.string().guid()),
          dropped: z.array(z.string().guid()),
        }),
      ),
      total: fraction.nullable(),
    }),
  ),
});
export type AcademyCourseGradebook = z.infer<typeof academyCourseGradebookSchema>;
