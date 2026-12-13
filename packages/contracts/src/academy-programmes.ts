import { z } from 'zod';
import { ACADEMY_CURRICULUM_PATHS } from './academy-catalogue.js';
import { ACADEMY_COURSE_SLUG } from './academy-courses.js';

export const ACADEMY_PROGRAMME_COURSE_STATES = ['completed', 'enrolled', 'not_enrolled'] as const;
export type AcademyProgrammeCourseState = (typeof ACADEMY_PROGRAMME_COURSE_STATES)[number];
export const ACADEMY_PROGRAMMES_LIST_MAX = 200;
export const academyProgrammeCertId = (slug: string) => `programme:${slug}`;

export const ACADEMY_PROGRAMME_RESERVED_SLUGS = ['invitations'] as const;
export const academyProgrammeSlugSchema = z.string().min(3).max(48).regex(ACADEMY_COURSE_SLUG);
export const academyProgrammeCourseSlugSchema = z.enum(ACADEMY_CURRICULUM_PATHS);

export const academySaveProgrammeInputSchema = z
  .object({
    slug: academyProgrammeSlugSchema,
    title: z.string().trim().min(1).max(120),
    summary: z.string().trim().max(1000),
    courseSlugs: z.array(academyProgrammeCourseSlugSchema).max(ACADEMY_CURRICULUM_PATHS.length),
    expectedRevision: z.number().int().positive().nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine((input) => new Set(input.courseSlugs).size === input.courseSlugs.length, {
    message: 'a course is in a programme once',
    path: ['courseSlugs'],
  });
export type AcademySaveProgrammeInput = z.infer<typeof academySaveProgrammeInputSchema>;

export const academyProgrammeRecordSchema = z.object({
  slug: academyProgrammeSlugSchema,
  title: z.string(),
  summary: z.string(),
  courseSlugs: z.array(academyProgrammeCourseSlugSchema),
  revision: z.number().int().positive(),
  updatedAt: z.coerce.date(),
});
export type AcademyProgrammeRecord = z.infer<typeof academyProgrammeRecordSchema>;

export const academyProgrammeCourseSchema = z.object({
  slug: academyProgrammeCourseSlugSchema,
  state: z.enum(ACADEMY_PROGRAMME_COURSE_STATES),
  items: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
});
export type AcademyProgrammeCourse = z.infer<typeof academyProgrammeCourseSchema>;

export const academyProgrammeCertificateSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('earned'),
    certId: z.string(),
    publicId: z.string().regex(/^[0-9a-f]{32}$/),
    grantedAt: z.iso.datetime({ offset: true }),
    status: z.enum(['valid', 'revoked']),
  }),
  z.object({ state: z.literal('not_earned'), certId: z.string() }),
]);
export type AcademyProgrammeCertificate = z.infer<typeof academyProgrammeCertificateSchema>;

export const academyProgrammeSchema = z.object({
  slug: academyProgrammeSlugSchema,
  title: z.string(),
  summary: z.string(),
  courses: z.array(academyProgrammeCourseSchema),
  counts: z.object({
    completed: z.number().int().nonnegative(),
    enrolled: z.number().int().nonnegative(),
    notEnrolled: z.number().int().nonnegative(),
  }),
  certificate: academyProgrammeCertificateSchema,
});
export type AcademyProgramme = z.infer<typeof academyProgrammeSchema>;

export const academyProgrammeInputSchema = z.object({ slug: academyProgrammeSlugSchema }).strict();
export const academyProgrammesInputSchema = z
  .object({
    limit: z.number().int().min(1).max(ACADEMY_PROGRAMMES_LIST_MAX),
    mine: z.boolean().optional(),
  })
  .strict();
