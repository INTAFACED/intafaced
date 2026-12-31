import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

/** All that ever came into Spending and all that ever left it, at each moment asked for. What lay there then is the first less the second. */
export const BANK_PARTNER_PAST = defineProcedure({
  ...base,
  name: 'bank.partnerPast',
  kind: 'query',
  path: 'partnerPast',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z.object({ at: z.array(z.string().datetime()).min(1).max(60) }).strict(),
  output: z.discriminatedUnion('held', [
    z.object({ held: z.literal(false) }),
    z.object({
      held: z.literal(true),
      moments: z.array(
        z.object({
          at: z.string(),
          assets: z.array(z.object({ assetId: assetIdSchema, came: z.string(), left: z.string() })),
        }),
      ),
    }),
  ]),
  samples: [
    { verdict: 'accept', input: { at: ['2027-01-01T00:00:00.000Z'] } },
    { verdict: 'refuse', input: { at: [] } },
    { verdict: 'refuse', input: { at: ['yesterday'] } },
  ],
});
