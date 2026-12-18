import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { lapseOutput, partnerForCustomer, rebindForCustomer, SESSION_KEY_PATTERN, SHARE_SURFACES } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_AFFILIATES_MY_PARTNER_APPLICATION = defineProcedure({
  ...base,
  name: 'identity.affiliates.myPartnerApplication',
  kind: 'query',
  path: 'affiliates.myPartnerApplication',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: partnerForCustomer.nullable(),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_PARTNER_ELIGIBILITY = defineProcedure({
  ...base,
  name: 'identity.affiliates.partnerEligibility',
  kind: 'query',
  path: 'affiliates.partnerEligibility',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ requiredCount: z.number().int().positive(), qualifiedCount: z.number().int().nonnegative(), eligible: z.boolean() }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_APPLY_PARTNER = defineProcedure({
  ...base,
  name: 'identity.affiliates.applyPartner',
  kind: 'mutation',
  path: 'affiliates.applyPartner',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: partnerForCustomer,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AFFILIATES_MY_SUB_TREE = defineProcedure({
  ...base,
  name: 'identity.affiliates.mySubTree',
  kind: 'query',
  path: 'affiliates.mySubTree',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    depth: z.number().int().positive(),
    members: z.array(z.object({ handle: z.string(), level: z.number().int().positive(), joinedAt: z.string() })),
    beyondDepth: z.number().int().nonnegative(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_CREATE_SHARE = defineProcedure({
  ...base,
  name: 'identity.affiliates.createShare',
  kind: 'mutation',
  path: 'affiliates.createShare',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    token: z.string().guid(),
    referrerId: z.string().guid(),
    hits: z.number().int(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_REVOKE_SHARE = defineProcedure({
  ...base,
  name: 'identity.affiliates.revokeShare',
  kind: 'mutation',
  path: 'affiliates.revokeShare',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    token: z.string().guid(),
    referrerId: z.string().guid(),
    hits: z.number().int(),
    revokedAt: z.string(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_MY_CODE = defineProcedure({
  ...base,
  name: 'identity.affiliates.myCode',
  kind: 'query',
  path: 'affiliates.myCode',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ code: z.string(), createdAt: z.string() }).nullable(),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_CREATE_CODE = defineProcedure({
  ...base,
  name: 'identity.affiliates.createCode',
  kind: 'mutation',
  path: 'affiliates.createCode',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ code: z.string(), createdAt: z.string() }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_MY_REFERRER = defineProcedure({
  ...base,
  name: 'identity.affiliates.myReferrer',
  kind: 'query',
  path: 'affiliates.myReferrer',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z
    .object({
      userId: z.string().guid(),
      referrerId: z.string().guid(),
      attributedAt: z.string(),
    })
    .nullable(),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_MY_LAPSE = defineProcedure({
  ...base,
  name: 'identity.affiliates.myLapse',
  kind: 'query',
  path: 'affiliates.myLapse',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    state: z.enum(['unset', 'none', 'active']),
    periodSeconds: z.number().int().nullable(),
    lastActivityAt: z.string().nullable(),
    endsAt: z.string().nullable(),
    ended: lapseOutput.nullable(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_MY_ANCESTORS = defineProcedure({
  ...base,
  name: 'identity.affiliates.myAncestors',
  kind: 'query',
  path: 'affiliates.myAncestors',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(z.string().guid()),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_MY_ACCRUALS = defineProcedure({
  ...base,
  name: 'identity.affiliates.myAccruals',
  kind: 'query',
  path: 'affiliates.myAccruals',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(500) }),
  output: z.object({
    rows: z.array(
      z.object({
        feeEventId: z.string(),
        beneficiaryId: z.string().guid(),
        payerId: z.string().guid(),
        hop: z.number().int(),
        rate: z.string(),
        feeAmount: z.string(),
        commissionAmount: z.string(),
        asset: z.string(),
        accruedAt: z.string(),
        sourceModule: z.string(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AFFILIATES_UNPAID_COMMISSIONS = defineProcedure({
  ...base,
  name: 'identity.affiliates.unpaidCommissions',
  kind: 'query',
  path: 'affiliates.unpaidCommissions',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(500) }),
  output: z.object({
    total: z.number().int().nonnegative(),
    rows: z.array(
      z.object({
        feeEventId: z.string(),
        hop: z.number().int(),
        beneficiaryId: z.string().guid(),
        commissionAmount: z.string(),
        asset: z.string(),
        accruedAt: z.string(),
        status: z.enum(['owed', 'held']),
        reason: z.string().nullable(),
        attempts: z.number().int(),
        nextAttemptAt: z.string().nullable(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AFFILIATES_SHARE_STATS = defineProcedure({
  ...base,
  name: 'identity.affiliates.shareStats',
  kind: 'query',
  path: 'affiliates.shareStats',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    token: z.string().guid(),
    surfaces: z.array(z.object({ surface: z.enum(SHARE_SURFACES), visits: z.number().int().nonnegative() })),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_SHARE_TAG = defineProcedure({
  ...base,
  name: 'identity.affiliates.shareTag',
  kind: 'mutation',
  path: 'affiliates.shareTag',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ surface: z.enum(SHARE_SURFACES) }),
  output: z.object({ tag: z.string(), token: z.string().guid(), surface: z.enum(SHARE_SURFACES) }),
  samples: [
    { verdict: 'accept', input: { surface: 'promotion' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AFFILIATES_ATTACH_WINDOW = defineProcedure({
  ...base,
  name: 'identity.affiliates.attachWindow',
  kind: 'query',
  path: 'affiliates.attachWindow',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    state: z.enum(['unset', 'open', 'closed']),
    accountCreatedAt: z.string(),
    windowSeconds: z.number().int().nullable(),
    closesAt: z.string().nullable(),
    reopenedAt: z.string().nullable(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_MY_REBIND = defineProcedure({
  ...base,
  name: 'identity.affiliates.myRebind',
  kind: 'query',
  path: 'affiliates.myRebind',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: rebindForCustomer.nullable(),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_WITHDRAW_REBIND = defineProcedure({
  ...base,
  name: 'identity.affiliates.withdrawRebind',
  kind: 'mutation',
  path: 'affiliates.withdrawRebind',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ requestId: z.string().uuid() }),
  output: rebindForCustomer,
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AFFILIATES_SHARE_TAG_HIT = defineProcedure({
  ...base,
  name: 'identity.affiliates.shareTagHit',
  kind: 'mutation',
  path: 'affiliates.shareTagHit',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ tag: z.string().min(1).max(200), sessionKey: z.string().regex(SESSION_KEY_PATTERN) }),
  output: z.object({
    token: z.string().guid(),
    surface: z.enum(SHARE_SURFACES),
    counted: z.boolean(),
  }),
  samples: [
    { verdict: 'accept', input: { tag: 'USDC', sessionKey: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AFFILIATES_SHARE_HITS = defineProcedure({
  ...base,
  name: 'identity.affiliates.shareHits',
  kind: 'mutation',
  path: 'affiliates.shareHits',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ token: z.string().guid() }),
  output: z.object({ hits: z.number().int(), attributed: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { token: '00000000-0000-0000-0000-000000000000' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AFFILIATES_REQUEST_REBIND = defineProcedure({
  ...base,
  name: 'identity.affiliates.requestRebind',
  kind: 'mutation',
  path: 'affiliates.requestRebind',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ token: z.string().uuid(), reason: z.string().min(3).max(500) }),
  output: rebindForCustomer,
  samples: [
    { verdict: 'accept', input: { token: '00000000-0000-0000-0000-000000000000', reason: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
