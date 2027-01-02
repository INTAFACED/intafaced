import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const SECURITY_LOG_MAX = 100;

export const SECURITY_LOG_KINDS = [
  'account_made',
  'email_verified',
  'signed_in',
  'api_key_created',
  'api_key_revoked',
  'totp_added',
  'totp_removed',
  'totp_replaced',
  'recovery_codes_renewed',
  'passkey_added',
  'passkey_removed',
  'signin_method_added',
  'signin_method_removed',
  'passkey_step_on',
  'passkey_step_off',
  'wallet_recovery_started',
  'wallet_recovery_stopped',
  'wallet_recovery_done',
  'password_changed',
  'anti_phishing_set',
  'anti_phishing_cleared',
  'account_frozen',
  'account_reactivated',
] as const;

export const SECURITY_MAIL_CHANGES = [
  'password_changed',
  'totp_added',
  'totp_removed',
  'totp_replaced',
  'recovery_codes_renewed',
  'passkey_added',
  'passkey_removed',
  'signin_method_added',
  'signin_method_removed',
  'passkey_step_on',
  'passkey_step_off',
  'wallet_recovery_started',
  'wallet_recovery_stopped',
  'wallet_recovery_done',
] as const;

const at = z.string().datetime({ offset: true });

const securityLog = z.object({
  events: z.array(z.object({ kind: z.enum(SECURITY_LOG_KINDS), at, userAgent: z.string().nullable(), label: z.string().nullable() })),
  passwordChangedAt: at.nullable(),
  lastMail: z.object({ change: z.enum(SECURITY_MAIL_CHANGES), at }).nullable(),
});

export const IDENTITY_SECURITY_LOG = defineProcedure({
  ...base,
  name: 'identity.securityLog',
  kind: 'query',
  path: 'securityLog',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(SECURITY_LOG_MAX) }).strict(),
  output: securityLog,
  samples: [
    { verdict: 'accept', input: { limit: 20 } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});
