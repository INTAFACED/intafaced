import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { supportKbSectionReadInputSchema } from './support-kb-library.js';
import { supportKbArticleSchema } from './support.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_KB_SECTION = defineProcedure({
  ...base,
  name: 'support.kbSection',
  kind: 'query',
  path: 'kbSection',
  access: { caller: 'public' },
  refusals: {},
  input: supportKbSectionReadInputSchema,
  output: z.object({
    category: z.object({ id: z.string(), name: z.string() }),
    section: z.object({ id: z.string(), name: z.string() }),
    articles: z.array(supportKbArticleSchema),
  }),
  samples: [
    { verdict: 'accept', input: { sectionId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
