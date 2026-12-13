import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { previewActInputSchema } from './quant-call-schemas.js';

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', refusals: {} } as const;

export const QUANT_PREVIEW_ACT = defineProcedure({
  ...base,
  name: 'quant.preview.act',
  kind: 'mutation',
  path: 'preview.act',
  access: { caller: 'signedIn' },
  input: previewActInputSchema,
  output: z.never(),
  samples: [
    { verdict: 'accept', input: { room: 'editor', action: 'compile' } },
    { verdict: 'refuse', input: 42 },
  ],
});
