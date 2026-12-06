import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

/**
 * svc-trade's list of the signed-in person's own live strategy runs (`GET /api/v1/quant/live-runs`, J-algo-dev-07), as
 * another service reads it for that person: svc-quant forwards the person's own edge-signed principal byte for byte, so
 * svc-trade answers only that person's runs.
 *
 * svc-quant reads it for one fact (J-algo-dev-06 #5): whether the person's wallet has signed the venue's agent permission
 * for a strategy on its sub-account and the venue lists it (`permission: 'active'`). The trading switch on the risk screen
 * turns on for live only then. Only the fields that read needs are named here; the route answers more, which a caller of
 * this record never sees.
 */
export const liveRunPermissionSchema = z.object({
  runId: z.string().min(1),
  strategyId: z.string().min(1),
  strategyVersion: z.number().int().positive(),
  subAccount: z.string().min(1),
  /** `active` once the venue lists the agent permission the person's wallet signed; `signing` before; `revoked` after. */
  permission: z.enum(['signing', 'active', 'revoked']),
});
export type LiveRunPermission = z.infer<typeof liveRunPermissionSchema>;

export const TRADE_LIVE_RUNS_LIST = defineProcedure({
  name: 'trade.liveRuns.list',
  service: 'svc-trade',
  transport: 'http',
  method: 'GET',
  path: '/api/v1/quant/live-runs',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {
    /** The user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset): there are no live runs to read. */
    'trade.user_venue_off': 'NOT_FOUND',
  },
  input: NO_INPUT,
  output: z.object({ runs: z.array(liveRunPermissionSchema) }),
  samples: [{ verdict: 'accept' }],
});
