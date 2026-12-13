import { defineProcedure, NO_INPUT } from './procedure.js';
import { curriculumImportStatusOut } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_CURRICULUM_IMPORT_STATUS = defineProcedure({
  ...base,
  name: 'academy.curriculumImportStatus',
  kind: 'query',
  path: 'curriculumImportStatus',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: { 'academy.slug_reserved': 'BAD_REQUEST' },
  input: NO_INPUT,
  output: curriculumImportStatusOut,
  samples: [{ verdict: 'accept' }],
});
