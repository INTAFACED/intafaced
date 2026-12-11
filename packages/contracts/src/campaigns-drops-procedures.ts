import { defineProcedure, NO_INPUT } from './procedure.js';
import { dropClaimInputSchema, dropClaimResultSchema, dropRoomSchema } from './campaigns-drops.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;

export const CAMPAIGNS_DROPS_ROOM = defineProcedure({
  ...base,
  name: 'campaigns.drops.room',
  kind: 'query',
  path: 'drops.room',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: NO_INPUT,
  output: dropRoomSchema,
  samples: [{ verdict: 'accept' }],
});

export const CAMPAIGNS_DROPS_CLAIM = defineProcedure({
  ...base,
  name: 'campaigns.drops.claim',
  kind: 'mutation',
  path: 'drops.claim',
  access: { caller: 'scope', scope: 'campaigns:write', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: dropClaimInputSchema,
  output: dropClaimResultSchema,
  samples: [
    { verdict: 'accept', input: { dropId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
