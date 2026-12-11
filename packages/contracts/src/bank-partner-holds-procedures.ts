import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { hold } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_PARTNER_HOLDS = defineProcedure({
  ...base,
  name: 'bank.partnerHolds',
  kind: 'query',
  path: 'partnerHolds',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.discriminatedUnion('held', [
    z.object({ held: z.literal(false) }),
    z.object({
      held: z.literal(true),
      label: z.string(),
      reported: z.boolean(),
      asOf: z.string().nullable(),
      balances: z.array(
        z.object({
          assetId: assetIdSchema,
          balance: z.string().nullable(),
          balanceAsOf: z.string().nullable(),
          heldBack: z.string().nullable(),
          withdrawable: z.string().nullable(),
        }),
      ),
      holds: z.array(hold),
      released: z.array(hold.extend({ releasedAt: z.string() })),
    }),
  ]),
  samples: [{ verdict: 'accept' }],
});
