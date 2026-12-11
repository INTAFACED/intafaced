import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString, potStateOutput } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_SPACES_SET_GOAL = defineProcedure({
  ...base,
  name: 'bank.spaces.setGoal',
  kind: 'mutation',
  path: 'spaces.setGoal',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid(), goalTarget: amountString.nullable() }),
  output: potStateOutput,
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111', goalTarget: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SPACES_CREATE = defineProcedure({
  ...base,
  name: 'bank.spaces.create',
  kind: 'mutation',
  path: 'spaces.create',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    assetId: assetIdSchema.min(1).max(16),
    name: z.string().min(1).max(64),
    goalTarget: amountString.optional(),
    lockedUntil: z.string().datetime({ offset: true }).optional(),
  }),
  output: z.object({ id: z.string(), name: z.string() }),
  samples: [
    { verdict: 'accept', input: { assetId: 'USDC', name: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
