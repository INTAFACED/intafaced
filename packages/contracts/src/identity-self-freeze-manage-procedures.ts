import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_SELF_FREEZE_MANAGE_WAIT = defineProcedure({
  ...base,
  name: 'identity.selfFreezeManage.wait',
  kind: 'query',
  path: 'selfFreezeManage.wait',
  access: { caller: 'scope', scope: 'identity:read' },
  output: z.object({ waitSeconds: z.number().int().min(0).nullable() }),
});

export const IDENTITY_SELF_FREEZE_MANAGE_LIFT = defineProcedure({
  ...base,
  name: 'identity.selfFreezeManage.lift',
  kind: 'mutation',
  path: 'selfFreezeManage.lift',
  access: { caller: 'scope', scope: 'identity:write' },
  input: z.object({ clientRequestId: z.string().min(1).max(128), stepUpApprovalId: z.string().min(1).max(128).nullish() }).strict(),
  output: z.object({ frozen: z.literal(false), changed: z.boolean(), liftedAt: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: { clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
