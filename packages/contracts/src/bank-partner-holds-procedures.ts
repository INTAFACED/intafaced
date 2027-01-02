import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { hold } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_PARTNER_HOLDS = defineProcedure({
  ...base,
  name: 'bank.partnerHolds',
  kind: 'query',
  path: 'partnerHolds',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  output: z.discriminatedUnion('held', [
    z.object({ held: z.literal(false) }),
    z.object({
      held: z.literal(true),
      label: z.string(),
      /** What may still leave to others within 24 hours. `everything`: what leaves the wallet counts too. Null or left out: nobody can say. */
      day: z.object({ left: z.string(), everything: z.boolean() }).nullable().optional(),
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
});
