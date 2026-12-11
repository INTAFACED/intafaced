import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { areaSchema, grantView, permissionEventView } from './pay-call-schemas.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_SUBMERCHANT_PERMISSION_AREAS = defineProcedure({
  ...base,
  name: 'pay.submerchantPermission.areas',
  kind: 'query',
  path: 'submerchantPermission.areas',
  access: { caller: 'scope', scope: 'pay:read', module: 'pay' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(areaSchema),
  samples: [{ verdict: 'accept' }],
});

export const PAY_SUBMERCHANT_PERMISSION_LIST = defineProcedure({
  ...base,
  name: 'pay.submerchantPermission.list',
  kind: 'query',
  path: 'submerchantPermission.list',
  access: { caller: 'scope', scope: 'pay:read', module: 'pay' },
  refusals: {},
  input: z.object({
    subjectMerchantId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(grantView),
  samples: [
    { verdict: 'accept', input: { subjectMerchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBMERCHANT_PERMISSION_HISTORY = defineProcedure({
  ...base,
  name: 'pay.submerchantPermission.history',
  kind: 'query',
  path: 'submerchantPermission.history',
  access: { caller: 'scope', scope: 'pay:read', module: 'pay' },
  refusals: {},
  input: z.object({
    subjectMerchantId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(permissionEventView),
  samples: [
    { verdict: 'accept', input: { subjectMerchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

const permissionChangeInput = z.object({
  granteeMerchantId: z.string().guid(),
  subjectMerchantId: z.string().guid(),
  area: areaSchema,
  reason: z.string().trim().min(3).max(500),
});
const permissionChangeSamples = [
  {
    verdict: 'accept',
    input: {
      granteeMerchantId: '11111111-1111-4111-8111-111111111111',
      subjectMerchantId: '22222222-2222-4222-8222-222222222222',
      area: 'payment',
      reason: 'Runs refunds for this shop',
    },
  },
  { verdict: 'refuse', input: 42 },
] as const;

export const PAY_SUBMERCHANT_PERMISSION_GRANT = defineProcedure({
  ...base,
  name: 'pay.submerchantPermission.grant',
  kind: 'mutation',
  path: 'submerchantPermission.grant',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: permissionChangeInput,
  output: permissionEventView,
  samples: permissionChangeSamples,
});

export const PAY_SUBMERCHANT_PERMISSION_REVOKE = defineProcedure({
  ...base,
  name: 'pay.submerchantPermission.revoke',
  kind: 'mutation',
  path: 'submerchantPermission.revoke',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: permissionChangeInput,
  output: permissionEventView,
  samples: permissionChangeSamples,
});
