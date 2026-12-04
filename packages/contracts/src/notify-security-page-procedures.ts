import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

/**
 * svc-notify `securityPage.*`: the public Security page's post-quantum protections, each listed only while its
 * live check passes. A check reports a reading (`record`, a founder call); `read` (signed-out) answers the protections
 * whose newest reading passed and is younger than the check's own bound. A check that is red, stale or has never
 * reported leaves its protection out: the page lists only what is protected, never a protection in doubt.
 */

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc' } as const;

/**
 * Each protection the page may list, with how long one passing reading of its check stands. The bound follows the check's
 * cadence: the hourly handshake to our public hosts stands two hours (one missed run is not a red), and a check that
 * reports from main's runs stands two days. Older than its bound, a protection is hidden as if its check were red.
 */
export const SECURITY_PROTECTIONS = [
  /** An hourly TLS handshake to the public hosts reports the negotiated group. */
  { id: 'tls-inbound', maxAgeSeconds: 2 * 60 * 60 },
  /** The outbound handshake test to the venue and partners. */
  { id: 'tls-outbound', maxAgeSeconds: 2 * 24 * 60 * 60 },
  /** The post-quantum passkey test on main. */
  { id: 'passkeys-mldsa', maxAgeSeconds: 2 * 24 * 60 * 60 },
  /** The hybrid signature on sensitive account actions, its test on main. */
  { id: 'sensitive-actions-hybrid', maxAgeSeconds: 2 * 24 * 60 * 60 },
  /** J-wallet-27 passing in the Real-app journeys run on main. */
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

/** The Security page as a visitor reads it: only the protections whose check passed inside its bound, in catalogue order. */
export const securityPageSchema = z.object({
  protections: z.array(z.object({ id: securityProtectionIdSchema, checkedAt: z.string() })),
});
export type SecurityPage = z.infer<typeof securityPageSchema>;

/** One check's result. (`check`, `observedAt`) is the key: a replay is one row, a different result at that instant is refused. */
export const securityReadingInputSchema = z
  .object({
    check: securityProtectionIdSchema,
    observedAt: z.string().datetime(),
    result: z.enum(['pass', 'fail']),
    /** Where the result can be read again: the run, job or test that produced it. */
    source: z.string().trim().min(1).max(500),
  })
  .strict();
export type SecurityReadingInput = z.infer<typeof securityReadingInputSchema>;

export const SECURITY_PAGE_REFUSALS = {
  /** The page is off until the owner approves its public text (NOTIFY_SECURITY_PAGE_ON). */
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
