import { defineProcedure } from './procedure.js';
import { dropClaimInputSchema, dropClaimResultSchema, dropRoomSchema } from './campaigns-drops.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc', refusals: {} } as const;

export const CAMPAIGNS_DROPS_ROOM = defineProcedure({
  ...base,
  name: 'campaigns.drops.room',
  kind: 'query',
  path: 'drops.room',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  output: dropRoomSchema,
});

export const CAMPAIGNS_DROPS_CLAIM = defineProcedure({
  ...base,
  name: 'campaigns.drops.claim',
  kind: 'mutation',
  path: 'drops.claim',
  access: { caller: 'scope', scope: 'campaigns:write', module: 'campaigns', plane: 'fiat' },
  input: dropClaimInputSchema,
  output: dropClaimResultSchema,
  samples: [
    { verdict: 'accept', input: { dropId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
