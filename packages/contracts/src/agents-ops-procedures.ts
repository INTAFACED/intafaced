import { z } from 'zod';
import { defineProcedure, NO_INPUT, type Refusals } from './procedure.js';

/**
 * svc-agents `ops.reconcileSpendHolds` (AG-spend-01, #6044): operator door that releases spend holds older than the
 * owner-configured `AGENTS_SPEND_HOLD_MAX_AGE_SECONDS` whose usage was never recorded, along with their think claims.
 * Requires `admin:write` on an interactive personal session with two-factor authentication (`mfa`). A blank owner age
 * refuses `agents.spend_hold_max_age_unset` with no default.
 */
const base = { service: 'svc-agents', module: 'agents', transport: 'trpc' } as const;

export const AGENTS_OPS_RECONCILE_SPEND_HOLDS = defineProcedure({
  ...base,
  name: 'agents.ops.reconcileSpendHolds',
  kind: 'mutation',
  path: 'ops.reconcileSpendHolds',
  access: { caller: 'scope', scope: 'admin:write', module: 'agents', person: true, check: 'requireMfa' },
  refusals: Object.freeze({
    'agents.spend_hold_max_age_unset': 'PRECONDITION_FAILED',
    'agents.spend_limit_invalid': 'BAD_REQUEST',
    'agents.capability_unavailable': 'SERVICE_UNAVAILABLE',
  }) satisfies Refusals,
  input: NO_INPUT,
  output: z.object({
    released: z.number().int().nonnegative(),
    maxAgeSeconds: z.string().min(1),
    reconciledAt: z.string().datetime(),
  }),
  samples: [{ verdict: 'accept' }],
});
