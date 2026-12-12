import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const SIGNIN_LOG_METHODS = ['password', 'email_code', 'passkey', 'linked', 'new_device', 'sign_up'] as const;
export type SigninLogMethod = (typeof SIGNIN_LOG_METHODS)[number];

export const SECURITY_LOG_KINDS = [
  'signed_in',
  'totp_added',
  'totp_removed',
  'totp_replaced',
  'passkey_added',
  'passkey_removed',
  'password_changed',
  'new_device',
  'api_key_created',
  'api_key_revoked',
  'agent_key_created',
  'agent_key_revoked',
  'account_frozen',
  'account_unfrozen',
] as const;

export const securityLogEventSchema = z.object({
  id: z.string(),
  kind: z.enum(SECURITY_LOG_KINDS),
  at: z.string(),
  method: z.enum(SIGNIN_LOG_METHODS).nullable(),
  subject: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type SecurityLogEvent = z.infer<typeof securityLogEventSchema>;

export const IDENTITY_SECURITY_LOG = defineProcedure({
  ...base,
  name: 'identity.securityLog',
  kind: 'query',
  path: 'securityLog',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(200) }).strict(),
  output: z.object({ events: z.array(securityLogEventSchema), more: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { limit: 5 } },
    { verdict: 'refuse', input: { limit: 0 } },
    { verdict: 'refuse', input: 42 },
  ],
});
