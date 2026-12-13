import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const PASSKEY_PURPOSES = ['signin', 'money_out', 'security_change'] as const;

export const row = z.object({
  credentialId: z.string(),
  label: z.string().nullable(),
  kind: z.enum(['platform', 'cross_device', 'security_key', 'unknown']),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  purposes: z.array(z.enum(PASSKEY_PURPOSES)),
});

export const IDENTITY_LIST_PASSKEYS = defineProcedure({
  ...base,
  name: 'identity.listPasskeys',
  kind: 'query',
  path: 'listPasskeys',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(200) }).strict(),
  output: z.object({ passkeys: z.array(row), maxPerAccount: z.number().int().nullable(), secondStep: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
