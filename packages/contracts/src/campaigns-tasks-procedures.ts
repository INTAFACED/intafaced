import { defineProcedure } from './procedure.js';
import { welcomeChecklistSchema, welcomeClaimInputSchema, welcomeClaimResultSchema, welcomeListInputSchema } from './campaigns-rewards.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;

export const CAMPAIGNS_TASKS_WELCOME_LIST = defineProcedure({
  ...base,
  name: 'campaigns.tasks.welcome.list',
  kind: 'query',
  path: 'tasks.welcome.list',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: welcomeListInputSchema,
  output: welcomeChecklistSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const CAMPAIGNS_TASKS_WELCOME_CLAIM = defineProcedure({
  ...base,
  name: 'campaigns.tasks.welcome.claim',
  kind: 'mutation',
  path: 'tasks.welcome.claim',
  access: { caller: 'scope', scope: 'campaigns:write', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: welcomeClaimInputSchema,
  output: welcomeClaimResultSchema,
  samples: [
    { verdict: 'accept', input: { event: 'trade.fill' } },
    { verdict: 'refuse', input: 42 },
  ],
});
