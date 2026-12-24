import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_API_KEYS_REVOKE = defineProcedure({
  ...base,
  name: 'identity.apiKeys.revoke',
  kind: 'mutation',
  path: 'apiKeys.revoke',
  access: { caller: 'scope', scope: 'identity:write' },
  input: z.object({ keyId: z.string().guid() }),
  output: z.object({ revoked: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { keyId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_API_KEYS_LIST = defineProcedure({
  ...base,
  name: 'identity.apiKeys.list',
  kind: 'query',
  path: 'apiKeys.list',
  access: { caller: 'scope', scope: 'identity:read' },
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      prefix: z.string(),
      scopes: z.array(z.string()),
      lastUsedAt: z.string().nullable(),
      revoked: z.boolean(),
      mode: z.enum(['live', 'sandbox']),
      requireSignature: z.boolean(),
      requireNonEmptyIpAllowlist: z.boolean(),
      ipAllowlist: z.array(z.string()),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
