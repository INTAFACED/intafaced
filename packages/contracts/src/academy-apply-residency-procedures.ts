import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { residencyOut } from './academy-open-residencies-procedures.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_APPLY_RESIDENCY = defineProcedure({
  ...base,
  name: 'academy.applyResidency',
  kind: 'mutation',
  path: 'applyResidency',
  access: { caller: 'scope', scope: 'academy:write', module: 'academy' },
  refusals: { 'academy.residency_already_open': 'CONFLICT', 'academy.residency_invalid': 'BAD_REQUEST' },
  input: z.object({ cohortSlug: z.string().min(3).max(48), statement: z.string().min(20).max(2000) }),
  output: residencyOut,
  samples: [
    { verdict: 'accept', input: { cohortSlug: 'placeholder', statement: 'placeholderxxxxxxxxx' } },
    { verdict: 'refuse', input: 42 },
  ],
});
