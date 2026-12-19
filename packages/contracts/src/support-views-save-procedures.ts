import { defineProcedure } from './procedure.js';
import { supportViewSaveInputSchema, supportViewSchema } from './support.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_VIEWS_SAVE = defineProcedure({
  ...base,
  name: 'support.viewsSave',
  kind: 'mutation',
  path: 'viewsSave',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: supportViewSaveInputSchema,
  output: supportViewSchema,
  samples: [
    { verdict: 'accept', input: { name: 'USDC', expectedRevision: 0, shared: true, filter: {}, reason: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
