import { defineProcedure } from './procedure.js';
import { quantLakeCatalogueInputSchema, quantLakeCatalogueSchema } from './quant-research.js';

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc' } as const;

export const QUANT_LAKE_CATALOGUE = defineProcedure({
  ...base,
  name: 'quant.lake.catalogue',
  kind: 'query',
  path: 'lake.catalogue',
  access: { caller: 'jurisdiction', module: 'quant', plane: 'fiat' },
  refusals: {},
  input: quantLakeCatalogueInputSchema,
  output: quantLakeCatalogueSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
