import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc' } as const;

export const SECURITY_PROTECTIONS = [
  { id: 'tls-inbound', maxAgeSeconds: 2 * 60 * 60 },
  { id: 'tls-outbound', maxAgeSeconds: 2 * 24 * 60 * 60 },
  { id: 'passkeys-mldsa', maxAgeSeconds: 2 * 24 * 60 * 60 },
  { id: 'sensitive-actions-hybrid', maxAgeSeconds: 2 * 24 * 60 * 60 },
  { id: 'pq-account-withdrawal', maxAgeSeconds: 2 * 24 * 60 * 60 },
] as const;

export const securityProtectionIdSchema = z.enum([
  'tls-inbound',
  'tls-outbound',
  'passkeys-mldsa',
  'sensitive-actions-hybrid',
  'pq-account-withdrawal',
] satisfies (typeof SECURITY_PROTECTIONS)[number]['id'][]);
export type SecurityProtectionId = z.infer<typeof securityProtectionIdSchema>;

export const securityPageSchema = z.object({
  protections: z.array(z.object({ id: securityProtectionIdSchema, checkedAt: z.string() })),
});
export type SecurityPage = z.infer<typeof securityPageSchema>;

export const securityReadingInputSchema = z
  .object({
    check: securityProtectionIdSchema,
    observedAt: z.string().datetime(),
    result: z.enum(['pass', 'fail']),
    source: z.string().trim().min(1).max(500),
  })
  .strict();
export type SecurityReadingInput = z.infer<typeof securityReadingInputSchema>;

export const SECURITY_PAGE_REFUSALS = {
  off: 'notify.security_page_off',
  conflict: 'notify.security_reading_conflict',
  future: 'notify.security_reading_future',
} as const;

export const NOTIFY_SECURITY_PAGE_READ = defineProcedure({
  ...base,
  name: 'notify.securityPage.read',
  kind: 'query',
  path: 'securityPage.read',
  access: { caller: 'public' },
  refusals: { [SECURITY_PAGE_REFUSALS.off]: 'PRECONDITION_FAILED' },
  input: NO_INPUT,
  output: securityPageSchema,
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_SECURITY_PAGE_RECORD = defineProcedure({
  ...base,
  name: 'notify.securityPage.record',
  kind: 'mutation',
  path: 'securityPage.record',
  access: { caller: 'scope', scope: 'admin:write', module: 'notify' },
  refusals: { [SECURITY_PAGE_REFUSALS.conflict]: 'CONFLICT', [SECURITY_PAGE_REFUSALS.future]: 'BAD_REQUEST' },
  input: securityReadingInputSchema,
  output: securityReadingInputSchema,
  samples: [
    {
      verdict: 'accept',
      input: { check: 'tls-inbound', observedAt: '2026-01-01T00:00:00.000Z', result: 'pass', source: 'TEST hourly handshake' },
    },
    { verdict: 'refuse', input: { check: 'unknown-check', observedAt: '2026-01-01T00:00:00.000Z', result: 'pass', source: 'x' } },
  ],
});
