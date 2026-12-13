import { defineProcedure } from './procedure.js';
import { distributionsMineInputSchema, distributionsMineSchema } from './campaigns-distribution.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;

export const CAMPAIGNS_DISTRIBUTION_MINE = defineProcedure({
  ...base,
  name: 'campaigns.distribution.mine',
  kind: 'query',
  path: 'distribution.mine',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: distributionsMineInputSchema,
  output: distributionsMineSchema,
  samples: [
    { verdict: 'accept', input: { kind: 'airdrop' } },
    { verdict: 'refuse', input: 42 },
  ],
});
