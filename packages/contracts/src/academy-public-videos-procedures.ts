import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { academyPublicVideoSchema } from './academy-catalogue.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_PUBLIC_VIDEOS = defineProcedure({
  ...base,
  name: 'academy.publicVideos',
  kind: 'query',
  path: 'publicVideos',
  access: { caller: 'public' },
  refusals: { 'academy.video_storage_unconfigured': 'PRECONDITION_FAILED' },
  input: NO_INPUT,
  output: z.array(academyPublicVideoSchema),
  samples: [{ verdict: 'accept' }],
});
