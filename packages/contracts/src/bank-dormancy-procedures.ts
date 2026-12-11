import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_DORMANCY_NOTICES = defineProcedure({
  ...base,
  name: 'bank.dormancy.notices',
  kind: 'query',
  path: 'dormancy.notices',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(
    z.object({
      assetId: assetIdSchema,
      fee: z.string(),
      debitDate: z.string(),
      inactiveDays: z.number().int(),
      state: z.enum(['noticed', 'cancelled', 'skipped_zero', 'skipped_insufficient', 'charged']),
      partnerMoveId: z.string().nullable(),
      noticedAt: z.string(),
      settledAt: z.string().nullable(),
    }),
  ),
  samples: [{ verdict: 'accept' }],
});
