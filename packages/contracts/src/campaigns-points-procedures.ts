import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { pointsConvertInputSchema, pointsProgrammeSchema, pointsRedeemInputSchema } from './campaigns-points.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc', refusals: {} } as const;

export const CAMPAIGNS_POINTS_PROGRAMME = defineProcedure({
  ...base,
  name: 'campaigns.points.programme',
  kind: 'query',
  path: 'points.programme',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  output: pointsProgrammeSchema,
});

export const CAMPAIGNS_POINTS_CONVERT = defineProcedure({
  ...base,
  name: 'campaigns.points.convert',
  kind: 'mutation',
  path: 'points.convert',
  access: { caller: 'scope', scope: 'campaigns:write', module: 'campaigns', plane: 'fiat' },
  input: pointsConvertInputSchema,
  output: z.never(),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const CAMPAIGNS_POINTS_REDEEM = defineProcedure({
  ...base,
  name: 'campaigns.points.redeem',
  kind: 'mutation',
  path: 'points.redeem',
  access: { caller: 'scope', scope: 'campaigns:write', module: 'campaigns', plane: 'fiat' },
  input: pointsRedeemInputSchema,
  output: z.never(),
  samples: [
    { verdict: 'accept', input: { itemId: 'fee_saver' } },
    { verdict: 'refuse', input: 42 },
  ],
});
