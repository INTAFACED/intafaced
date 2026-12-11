import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyPublicLessonSchema } from './academy-courses.js';

/** svc-academy `publicLesson`: a lesson staff gave an address, read without an account at `/academy/<address>` (AC-articles-02). */

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PUBLIC_LESSON = defineProcedure({
  ...base,
  name: 'academy.publicLesson',
  kind: 'query',
  path: 'publicLesson',
  access: { caller: 'public' },
  refusals: { 'academy.curriculum_not_found': 'NOT_FOUND', 'academy.slug_reserved': 'BAD_REQUEST' },
  input: z.object({ slug: z.string().min(1).max(120) }).strict(),
  output: academyPublicLessonSchema,
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
