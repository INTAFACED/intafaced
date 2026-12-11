import { z } from 'zod';
import { API_KEY_CALL_LIMIT_MAX, API_KEY_KINDS, API_KEY_REVOKED_BY } from './api-keys.js';
import { defineProcedure } from './procedure.js';

export const DEVELOPER_SUPPORT_REQUEST_NOT_FOUND = 'identity.developer_request_not_found';
export const DEVELOPER_SUPPORT_KEY_NOT_FOUND = 'identity.key_not_found';

export const DEVELOPER_SUPPORT_KEY_LIMIT_MAX = 200;

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', kind: 'query' } as const;
const access = { caller: 'scope', scope: 'support:lookup', module: 'identity' } as const;
const USER = '00000000-0000-4000-8000-000000000017';

export const developerSupportKeysInputSchema = z
  .object({ userId: z.string().guid(), limit: z.number().int().min(1).max(DEVELOPER_SUPPORT_KEY_LIMIT_MAX) })
  .strict();
const instant = z.string().datetime();

export const developerSupportKeySchema = z
  .object({
    id: z.string().guid(),
    name: z.string(),
    prefix: z.string(),
    mode: z.enum(['live', 'sandbox']),
    kind: z.enum(API_KEY_KINDS),
    scopes: z.array(z.string()),
    ipAllowlist: z.array(z.string()),
    createdAt: instant,
    expiresAt: instant.nullable(),
    lastUsedAt: instant.nullable(),
    revoked: z.boolean(),
    revokedAt: instant.nullable(),
    revokedBy: z.enum(API_KEY_REVOKED_BY).nullable(),
  })
  .strict();
export type DeveloperSupportKey = z.infer<typeof developerSupportKeySchema>;

export const developerSupportKeysOutputSchema = z.object({ asOf: instant, keys: z.array(developerSupportKeySchema) }).strict();
export type DeveloperSupportKeys = z.infer<typeof developerSupportKeysOutputSchema>;

export const IDENTITY_DEVELOPER_SUPPORT_KEYS = defineProcedure({
  ...base,
  name: 'identity.developerSupport.keys',
  path: 'developerSupport.keys',
  access,
  refusals: {},
  input: developerSupportKeysInputSchema,
  output: developerSupportKeysOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: USER, limit: 50 } },
    { verdict: 'refuse', input: { userId: 'not-an-id', limit: 50 } },
  ],
});

export const developerSupportCallsInputSchema = z
  .object({
    userId: z.string().guid(),
    limit: z.number().int().min(1).max(API_KEY_CALL_LIMIT_MAX),
    requestId: z.string().trim().min(1).max(128).optional(),
    keyId: z.string().guid().optional(),
  })
  .strict();
export type DeveloperSupportCallsInput = z.infer<typeof developerSupportCallsInputSchema>;

export const developerSupportCallSchema = z
  .object({
    requestId: z.string(),
    keyId: z.string().guid(),
    keyName: z.string(),
    keyPrefix: z.string(),
    method: z.string(),
    path: z.string(),
    status: z.number().int(),
    errorCode: z.string().nullable(),
    outsideIpList: z.boolean(),
    at: z.string().datetime(),
  })
  .strict();
export type DeveloperSupportCall = z.infer<typeof developerSupportCallSchema>;

export const developerSupportCallsOutputSchema = z
  .object({ asOf: z.string().datetime(), calls: z.array(developerSupportCallSchema) })
  .strict();
export type DeveloperSupportCalls = z.infer<typeof developerSupportCallsOutputSchema>;

export const IDENTITY_DEVELOPER_SUPPORT_CALLS = defineProcedure({
  ...base,
  name: 'identity.developerSupport.calls',
  path: 'developerSupport.calls',
  access,
  refusals: { [DEVELOPER_SUPPORT_REQUEST_NOT_FOUND]: 'NOT_FOUND', [DEVELOPER_SUPPORT_KEY_NOT_FOUND]: 'NOT_FOUND' },
  input: developerSupportCallsInputSchema,
  output: developerSupportCallsOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: USER, limit: 50 } },
    { verdict: 'accept', input: { userId: USER, limit: 1, requestId: '3f0c8a52-1d3e-4c55-9d0a-6a1f0e2b7c11' } },
    { verdict: 'refuse', input: { userId: USER, limit: 0 } },
    { verdict: 'refuse', input: { userId: USER, limit: 50, body: 'no' } },
  ],
});

export const IDENTITY_DEVELOPER_SUPPORT_PROCEDURES = [IDENTITY_DEVELOPER_SUPPORT_KEYS, IDENTITY_DEVELOPER_SUPPORT_CALLS] as const;
