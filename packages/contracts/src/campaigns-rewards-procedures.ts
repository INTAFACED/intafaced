import { defineProcedure } from './procedure.js';
import { myRewardsInputSchema, myRewardsSchema } from './campaigns-rewards.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;

export const CAMPAIGNS_REWARDS_MINE = defineProcedure({
  ...base,
  name: 'campaigns.rewards.mine',
  kind: 'query',
  path: 'rewards.mine',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: myRewardsInputSchema,
  output: myRewardsSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
