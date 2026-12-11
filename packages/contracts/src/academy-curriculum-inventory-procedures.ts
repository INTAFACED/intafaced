import { defineProcedure, NO_INPUT } from './procedure.js';
import { curriculumInventoryOut } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_CURRICULUM_INVENTORY = defineProcedure({
  ...base,
  name: 'academy.curriculumInventory',
  kind: 'query',
  path: 'curriculumInventory',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.slug_reserved': 'BAD_REQUEST' },
  input: NO_INPUT,
  output: curriculumInventoryOut,
  samples: [{ verdict: 'accept' }],
});
