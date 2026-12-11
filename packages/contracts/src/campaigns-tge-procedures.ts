import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { tgeClaimInputSchema } from './campaigns-drops.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;

export const CAMPAIGNS_TGE_CLAIM = defineProcedure({
  ...base,
  name: 'campaigns.tge.claim',
  kind: 'mutation',
  path: 'tge.claim',
  access: { caller: 'scope', scope: 'campaigns:write', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: tgeClaimInputSchema,
  output: z.never(),
  samples: [
    { verdict: 'accept', input: { network: 'testnet' } },
    { verdict: 'refuse', input: 42 },
  ],
});
