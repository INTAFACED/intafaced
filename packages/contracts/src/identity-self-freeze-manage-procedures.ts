import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_SELF_FREEZE_MANAGE_WAIT = defineProcedure({
  ...base,
  name: 'identity.selfFreezeManage.wait',
  kind: 'query',
  path: 'selfFreezeManage.wait',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ waitSeconds: z.number().int().min(0).nullable() }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_SELF_FREEZE_MANAGE_LIFT = defineProcedure({
  ...base,
  name: 'identity.selfFreezeManage.lift',
  kind: 'mutation',
  path: 'selfFreezeManage.lift',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ clientRequestId: z.string().min(1).max(128), stepUpApprovalId: z.string().min(1).max(128).nullish() }).strict(),
  output: z.object({ frozen: z.literal(false), changed: z.boolean(), liftedAt: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: { clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
