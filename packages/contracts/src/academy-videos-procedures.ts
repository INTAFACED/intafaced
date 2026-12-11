import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { curriculumPath } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_VIDEOS = defineProcedure({
  ...base,
  name: 'academy.videos',
  kind: 'query',
  path: 'videos',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.video_storage_unconfigured': 'PRECONDITION_FAILED' },
  input: NO_INPUT,
  output: z.array(
    z.object({
      slug: z.string(),
      title: z.string(),
      path: curriculumPath,
      durationSeconds: z.number().int().nullable(),
      thumbnailUrl: z.string().nullable(),
      language: z.string().nullable(),
      captionsUrl: z.string().nullable(),
      captionsPublished: z.boolean(),
      transcriptPublished: z.boolean(),
    }),
  ),
  samples: [{ verdict: 'accept' }],
});
