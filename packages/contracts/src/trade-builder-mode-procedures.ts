import { z } from 'zod';
import { defineProcedure, NO_INPUT, type Refusals } from './procedure.js';

/**
 * External: Our builder address's account mode at each venue (J-ops-console-28), for the founder console. A venue pays builder fees
 * only to a builder address in the mode it requires (Hyperliquid: "Builder code addresses must be in standard mode to
 * accrue builder fees"), so svc-trade reads the mode at every venue an order can be routed to, beside the mode the venue
 * requires, and alerts the owner's named contact once when it leaves that mode. Read only: nothing moves.
 */

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const BUILDER_MODE_ALERTS_LISTED = 50;

export const builderModeReadSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('read'), mode: z.string().min(1), asOf: z.string() }),
  z.object({ status: z.literal('unknown'), code: z.string().min(1), message: z.string() }),
]);

export const builderModeRequiredSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('published'), mode: z.string().min(1) }),
  z.object({ status: z.literal('not_published') }),
  z.object({ status: z.literal('unknown') }),
]);

export const BUILDER_MODE_VERDICTS = ['required_mode', 'not_collected', 'not_published', 'unknown'] as const;

export const builderModeVenueSchema = z.object({
  venueId: z.string().min(1),
  displayName: z.string().nullable(),
  test: z.boolean(),
  builder: z.string().min(1),
  mode: builderModeReadSchema,
  required: builderModeRequiredSchema,
  verdict: z.enum(BUILDER_MODE_VERDICTS),
});

export const builderModeAlertSchema = z.object({
  id: z.string().min(1),
  venueId: z.string().min(1),
  builder: z.string().min(1),
  modeSeen: z.string().min(1),
  requiredMode: z.string().min(1),
  contact: z.string().min(1),
  openedAt: z.string(),
  clearedAt: z.string().nullable(),
  clearedMode: z.string().nullable(),
});

export const builderModeAlertingSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('on'), contact: z.string().min(1) }),
  z.object({ status: z.literal('refused'), code: z.literal('trade.builder_mode_alert_contact_unset'), message: z.string() }),
]);

export const builderAccountModeSchema = z.object({
  asOf: z.string(),
  builder: z.string().min(1),
  venues: z.array(builderModeVenueSchema),
  alerting: builderModeAlertingSchema,
  alerts: z.array(builderModeAlertSchema).max(BUILDER_MODE_ALERTS_LISTED),
});

const refuse = (map: Record<string, 'PRECONDITION_FAILED' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

export const TRADE_BUILDER_ACCOUNT_MODE = defineProcedure({
  ...base,
  name: 'trade.admin.builderFees.accountMode',
  kind: 'query',
  path: 'admin.builderFees.accountMode',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: refuse({
    'trade.user_venue_off': 'SERVICE_UNAVAILABLE',
    'trade.builder_address_unset': 'PRECONDITION_FAILED',
  }),
  input: NO_INPUT,
  output: builderAccountModeSchema,
  samples: [{ verdict: 'accept' }],
});

/**
 * How our builder address is recovered if the founder's passkey is lost, and when that was last tested (J-ops-console-28
 * #4). The console's own record, one entry per change: the newest entry is the recovery in force, a withdrawn entry or
 * none reads "No recovery recorded". Nothing here moves money or touches a key.
 */
export const BUILDER_RECOVERY_METHOD_MAX = 2000;

export const builderRecoveryRecordSchema = z.object({
  id: z.string().min(1),
  method: z.string().min(1),
  lastTestedAt: z.string(),
  recordedBy: z.string().min(1),
  recordedAt: z.string(),
});

export const builderRecoverySchema = z.object({
  asOf: z.string(),
  builder: z.string().min(1),
  record: builderRecoveryRecordSchema.nullable(),
});

export const TRADE_BUILDER_RECOVERY = defineProcedure({
  ...base,
  name: 'trade.admin.builderFees.recovery',
  kind: 'query',
  path: 'admin.builderFees.recovery',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: refuse({ 'trade.builder_address_unset': 'PRECONDITION_FAILED' }),
  input: NO_INPUT,
  output: builderRecoverySchema,
  samples: [{ verdict: 'accept' }],
});

const isoTime = z.string().datetime({ offset: true });

export const TRADE_BUILDER_RECOVERY_RECORD = defineProcedure({
  ...base,
  name: 'trade.admin.builderFees.recordRecovery',
  kind: 'mutation',
  path: 'admin.builderFees.recordRecovery',
  access: { caller: 'scope', scope: 'admin:write' },
  refusals: refuse({
    'trade.builder_address_unset': 'PRECONDITION_FAILED',
    'trade.builder_recovery_tested_in_future': 'PRECONDITION_FAILED',
  }),
  input: z.object({ method: z.string().trim().min(10).max(BUILDER_RECOVERY_METHOD_MAX), lastTestedAt: isoTime }).strict(),
  output: builderRecoverySchema,
  samples: [
    {
      verdict: 'accept',
      input: { method: 'TEST: restore from the sealed recovery phrase held offline', lastTestedAt: '2026-12-01T09:00:00Z' },
    },
    { verdict: 'refuse', input: { method: 'short', lastTestedAt: 'yesterday' } },
  ],
});

export const TRADE_BUILDER_RECOVERY_WITHDRAW = defineProcedure({
  ...base,
  name: 'trade.admin.builderFees.withdrawRecovery',
  kind: 'mutation',
  path: 'admin.builderFees.withdrawRecovery',
  access: { caller: 'scope', scope: 'admin:write' },
  refusals: refuse({
    'trade.builder_address_unset': 'PRECONDITION_FAILED',
    'trade.builder_recovery_changed': 'PRECONDITION_FAILED',
  }),
  input: z.object({ recordId: z.string().regex(/^\d+$/) }).strict(),
  output: builderRecoverySchema,
  samples: [
    { verdict: 'accept', input: { recordId: '1' } },
    { verdict: 'refuse', input: { recordId: 'latest' } },
  ],
});
