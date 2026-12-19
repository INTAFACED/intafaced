import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { merchantCustomerSeriesInputSchema, merchantCustomerSeriesSchema } from './merchant-portal.js';
import { merchantActivationSchema } from './merchant-activation.js';
import { id, limitInput, cursorInput } from './pay-founder-admin-procedures.js';
import { payPageSchema } from './pay-merchant-reads.js';
import {
  payActivityItemSchema,
  PAY_EXPORT_KINDS,
  payExportJobSchema,
  payExportDownloadSchema,
  payPayoutListItemSchema,
} from './pay-portal-reads.js';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_MERCHANT_OPS_CUSTOMERS_SERIES = defineProcedure({
  ...base,
  name: 'pay.merchantOps.customers.series',
  kind: 'query',
  path: 'merchantOps.customers.series',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: merchantCustomerSeriesInputSchema,
  output: merchantCustomerSeriesSchema,
  samples: [
    { verdict: 'accept', input: { customerRef: 'USDC', from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z', bucket: 'day' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_ACTIVATION_GET = defineProcedure({
  ...base,
  name: 'pay.merchantOps.activation.get',
  kind: 'query',
  path: 'merchantOps.activation.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: merchantActivationSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const teamRoles = ['admin', 'finance', 'developer', 'viewer'] as const;

export const memberRoleSchema = z.enum(['owner', ...teamRoles]);

export const teamMeSchema = z.object({ merchantId: z.string(), userId: z.string(), role: memberRoleSchema });

export const evidenceKinds = ['receipt', 'shipping_proof', 'customer_communication', 'terms_accepted', 'identity_check', 'other'] as const;

export const timestamp = z.string().datetime({ offset: true });

export const evidenceSchema = z.object({
  evidenceId: z.string(),
  kind: z.enum(evidenceKinds),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.string(),
  sha256: z.string(),
  note: z.string().nullable(),
  addedBy: z.string(),
  createdAt: timestamp,
  hasContent: z.boolean().optional(),
});

export const evidenceFileSchema = evidenceSchema.extend({ contentBase64: z.string() });

export const iso = z.string().datetime({ offset: true });

export const customerSummarySchema = z.object({
  customerCount: z.number().int(),
  activeSinceCount: z.number().int(),
  repeatCustomerCount: z.number().int(),
  activeSince: timestamp,
});

export const kybStatusSchema = z.enum(['none', 'pending', 'approved', 'rejected']);

export const kybCurrentSchema = z.object({ kybStatus: kybStatusSchema, kybRef: z.string().nullable(), mode: z.string() });

export const invitationSchema = z.array(
  z.object({ memberId: z.string(), merchantId: z.string(), role: z.enum(teamRoles), invitedAt: timestamp }),
);

export const memberSchema = z.object({
  memberId: z.string().nullable(),
  userId: z.string(),
  role: memberRoleSchema,
  status: z.enum(['active', 'invited', 'removed']),
  label: z.string().nullable(),
  invitedBy: z.string().nullable(),
  createdAt: timestamp,
  activatedAt: timestamp.nullable(),
  removedAt: timestamp.nullable(),
  cursor: z.string().nullable(),
});

export const unreadSchema = z.object({ unread: z.number().int() });

export const notificationKinds = [
  'payout_awaiting_approval',
  'settlement_failed',
  'payout_failed',
  'limit_threshold',
  'dispute_opened',
  'dispute_due',
  'webhook_failing',
  'operator_pause',
  'export_ready',
  'team_change',
  'payout_destination',
] as const;

export const preferenceSchema = z.object({
  kind: z.enum(notificationKinds),
  inApp: z.boolean(),
  threshold: z.string().nullable(),
  updatedBy: z.string().nullable(),
  updatedAt: timestamp.nullable(),
});

export const NOTIFICATION_KINDS = [
  'payout_awaiting_approval',
  'settlement_failed',
  'payout_failed',
  'limit_threshold',
  'dispute_opened',
  'dispute_due',
  'webhook_failing',
  'operator_pause',
  'export_ready',
  'team_change',
  'payout_destination',
] as const;

export const stamp = z.string().datetime({ offset: true });

export const healthSchema = z.object({
  asOf: stamp,
  endpoints: z.array(
    z.object({
      endpointId: z.string(),
      status: z.enum(['active', 'disabled']),
      consecutiveFailures: z.number().int().min(0),
      deliveries: z.object({
        pending: z.number().int().min(0),
        delivered: z.number().int().min(0),
        failed: z.number().int().min(0),
        dead: z.number().int().min(0),
        unknown: z.number().int().min(0).optional(),
      }),
      lastDeliveredAt: stamp.nullable(),
    }),
  ),
});

export const attemptsSchema = z.object({
  deliveryId: z.string(),
  attempts: z.array(
    z.object({
      attemptNo: z.number().int().min(1),
      at: stamp,
      outcome: z.enum(['delivered', 'failed', 'unknown']),
      statusCode: z.number().int().nullable(),
      error: z.string().nullable(),
      durationMs: z.number().min(0),
      resend: z.boolean(),
    }),
  ),
});

export const policySchema = z.object({
  endpointCap: z.number().int().nullable(),
  overlapMaxSeconds: z.number().int().nullable(),
  resendWindowSeconds: z.number().int().nullable(),
  retryScheduleSeconds: z.array(z.number().int()).nullable(),
  resendRate: z.object({ maxPerWindow: z.number().int(), windowMs: z.number().int() }).nullable(),
});

export const webhookCatalogueSchema = z
  .object({
    events: z.array(z.object({ type: z.string(), summary: z.string(), payloadSchema: z.record(z.string(), jsonValueSchema) }).strict()),
    ordering: z.string(),
    duplicates: z.string(),
  })
  .strict();

export const guideSchema = z.object({
  headers: z.object({ timestamp: z.string(), signature: z.string(), eventId: z.string() }),
  algorithm: z.string(),
  toleranceSeconds: z.number().int().nullable(),
  senderIps: z.array(z.string()).nullable(),
  vector: z.object({ secret: z.string(), timestamp: z.string(), body: z.string(), signature: z.string() }),
});

export const PAY_MERCHANT_OPS_TEAM_ME = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.me',
  kind: 'query',
  path: 'merchantOps.team.me',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: teamMeSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_DISPUTES_GET_EVIDENCE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.getEvidence',
  kind: 'query',
  path: 'merchantOps.disputes.getEvidence',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ evidenceId: id }),
  output: evidenceFileSchema,
  samples: [
    { verdict: 'accept', input: { evidenceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_CUSTOMERS_SUMMARY = defineProcedure({
  ...base,
  name: 'pay.merchantOps.customers.summary',
  kind: 'query',
  path: 'merchantOps.customers.summary',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ activeSince: iso }),
  output: customerSummarySchema,
  samples: [
    { verdict: 'accept', input: { activeSince: '2026-01-01T00:00:00.000Z' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_KYB_CURRENT = defineProcedure({
  ...base,
  name: 'pay.merchantOps.kyb.current',
  kind: 'query',
  path: 'merchantOps.kyb.current',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: kybCurrentSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_MY_INVITATIONS = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.myInvitations',
  kind: 'query',
  path: 'merchantOps.team.myInvitations',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: invitationSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_ACCEPT_INVITE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.acceptInvite',
  kind: 'mutation',
  path: 'merchantOps.team.acceptInvite',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay' },
  refusals: {},
  input: z.object({ memberId: id }),
  output: memberSchema,
  samples: [
    { verdict: 'accept', input: { memberId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_NOTIFICATIONS_UNREAD_COUNT = defineProcedure({
  ...base,
  name: 'pay.merchantOps.notifications.unreadCount',
  kind: 'query',
  path: 'merchantOps.notifications.unreadCount',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: unreadSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.notifications.preferences.list',
  kind: 'query',
  path: 'merchantOps.notifications.preferences.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: z.array(preferenceSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_SET = defineProcedure({
  ...base,
  name: 'pay.merchantOps.notifications.preferences.set',
  kind: 'mutation',
  path: 'merchantOps.notifications.preferences.set',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay' },
  refusals: {},
  input: z.object({
    kind: z.enum(NOTIFICATION_KINDS),
    inApp: z.boolean(),
    threshold: z
      .string()
      .regex(/^[0-9]+(\.[0-9]{1,18})?$/)
      .nullish(),
  }),
  output: preferenceSchema,
  samples: [
    { verdict: 'accept', input: { kind: 'payout_awaiting_approval', inApp: true } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_HEALTH = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.health',
  kind: 'query',
  path: 'merchantOps.webhooks.health',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: healthSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_ATTEMPTS = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.deliveries.attempts',
  kind: 'query',
  path: 'merchantOps.webhooks.deliveries.attempts',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ deliveryId: id }),
  output: attemptsSchema,
  samples: [
    { verdict: 'accept', input: { deliveryId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_POLICY = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.policy',
  kind: 'query',
  path: 'merchantOps.webhooks.policy',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: policySchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_GUIDE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.guide',
  kind: 'query',
  path: 'merchantOps.webhooks.guide',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: guideSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const ACTIVITY_OBJECT_TYPES = ['payment', 'team', 'kyb', 'dispute', 'export', 'approval', 'webhook'] as const;

export const kybEventSchema = z.object({
  seq: z.string(),
  fromStatus: z.string(),
  toStatus: z.string(),
  kybRef: z.string().nullable(),
  decidedBy: z.enum(['merchant', 'intafaced']),
  reason: z.string().nullable(),
  at: timestamp,
});

export const teamEventSchema = z.object({
  seq: z.string(),
  memberUserId: z.string(),
  action: z.string(),
  fromRole: z.string().nullable(),
  toRole: z.string().nullable(),
  actorId: z.string(),
  createdAt: timestamp,
});

export const exportJobSchema = payExportJobSchema;

export const notificationSchema = z.object({
  notificationId: z.string(),
  kind: z.enum(notificationKinds),
  title: z.string(),
  body: z.string().nullable(),
  subjectType: z.string().nullable(),
  subjectId: z.string().nullable(),
  createdAt: timestamp,
  readAt: timestamp.nullable(),
});

export const preferenceChangeSchema = z.object({
  seq: z.string(),
  kind: z.enum(notificationKinds),
  inApp: z.boolean(),
  threshold: z.string().nullable(),
  actorId: z.string(),
  createdAt: timestamp,
});

export const PAY_MERCHANT_OPS_ACTIVITY_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.activity.list',
  kind: 'query',
  path: 'merchantOps.activity.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    objectType: z.enum(ACTIVITY_OBJECT_TYPES).optional(),
    action: z.string().trim().min(1).max(64).optional(),
    actorId: z.string().trim().min(1).max(128).optional(),
    from: iso.optional(),
    to: iso.optional(),
    search: z.string().trim().min(1).max(200).optional(),
  }),
  output: payPageSchema(payActivityItemSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.list',
  kind: 'query',
  path: 'merchantOps.team.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    status: z.enum(['active', 'invited', 'removed']).optional(),
    role: z.enum(['owner', 'admin', 'finance', 'developer', 'viewer']).optional(),
    search: z.string().trim().min(1).max(200).optional(),
  }),
  output: z.object({ items: z.array(memberSchema), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_KYB_HISTORY = defineProcedure({
  ...base,
  name: 'pay.merchantOps.kyb.history',
  kind: 'query',
  path: 'merchantOps.kyb.history',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ limit: limitInput, cursor: cursorInput }),
  output: z.object({ items: z.array(kybEventSchema), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_HISTORY = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.history',
  kind: 'query',
  path: 'merchantOps.team.history',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ limit: limitInput, cursor: cursorInput }),
  output: z.object({ items: z.array(teamEventSchema), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_EXPORTS_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.exports.list',
  kind: 'query',
  path: 'merchantOps.exports.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    kind: z.enum(PAY_EXPORT_KINDS).optional(),
    status: z.enum(['queued', 'running', 'ready', 'failed', 'expired']).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    from: iso.optional(),
    to: iso.optional(),
  }),
  output: z.object({ items: z.array(exportJobSchema), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_EXPORTS_DOWNLOAD = defineProcedure({
  ...base,
  name: 'pay.merchantOps.exports.download',
  kind: 'query',
  path: 'merchantOps.exports.download',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ jobId: id }),
  output: payExportDownloadSchema,
  samples: [
    { verdict: 'accept', input: { jobId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_NOTIFICATIONS_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.notifications.list',
  kind: 'query',
  path: 'merchantOps.notifications.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    unreadOnly: z.boolean().optional(),
    kind: z.enum(NOTIFICATION_KINDS).optional(),
  }),
  output: z.object({ items: z.array(notificationSchema), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_HISTORY = defineProcedure({
  ...base,
  name: 'pay.merchantOps.notifications.preferences.history',
  kind: 'query',
  path: 'merchantOps.notifications.preferences.history',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ limit: limitInput, cursor: cursorInput }),
  output: z.object({ items: z.array(preferenceChangeSchema), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const assetIdIn = z.string().trim().min(1).max(32);

export const PAY_MERCHANT_OPS_EXPORTS_CREATE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.exports.create',
  kind: 'mutation',
  path: 'merchantOps.exports.create',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({
    requestId: id,
    kind: z.enum(PAY_EXPORT_KINDS),
    filters: z
      .object({
        from: iso.optional(),
        to: iso.optional(),
        status: z.string().max(32).optional(),
        assetId: assetIdIn.optional(),
        amountMin: z.string().optional(),
        amountMax: z.string().optional(),
      })
      .strict()
      .default({}),
    columns: z
      .array(z.string().regex(/^[a-z_]{1,64}$/))
      .max(32)
      .optional(),
    period: z
      .object({
        fromDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        toDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        timeZone: z.string().trim().min(1).max(64),
      })
      .strict()
      .optional(),
  }),
  output: payExportJobSchema,
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', kind: 'payments' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_EXPORTS_EXPIRE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.exports.expire',
  kind: 'mutation',
  path: 'merchantOps.exports.expire',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ jobId: id }),
  output: payExportJobSchema,
  samples: [
    { verdict: 'accept', input: { jobId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_DECLINE_INVITE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.declineInvite',
  kind: 'mutation',
  path: 'merchantOps.team.declineInvite',
  access: { caller: 'signedIn', check: 'membershipExit' },
  refusals: {},
  input: z.object({ memberId: id }),
  output: z.object({ declined: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { memberId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_PAYOUTS_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.payouts.list',
  kind: 'query',
  path: 'merchantOps.payouts.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    status: z.enum(['pending', 'posted', 'paid_out', 'failed']).optional(),
    assetId: assetIdIn.optional(),
    from: iso.optional(),
    to: iso.optional(),
    search: z.string().trim().min(1).max(200).optional(),
  }),
  output: payPageSchema(payPayoutListItemSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const endpointSchema = z.object({
  id: z.string(),
  url: z.string(),
  status: z.enum(['active', 'disabled']),
  disabledReason: z.string().nullish(),
  consecutiveFailures: z.number().int().min(0),
  eventTypes: z.array(z.string()).optional(),
  previousSecretUntil: stamp.nullish(),
  createdAt: stamp,
  updatedAt: stamp,
});

export const DELIVERY_STATUSES = ['pending', 'delivered', 'failed', 'dead', 'unknown'] as const;

export const deliveryStatuses = ['pending', 'delivered', 'failed', 'dead', 'unknown'] as const;

export const deliverySchema = z.object({
  id: z.string(),
  endpointId: z.string(),
  eventId: z.string().optional(),
  eventType: z.string(),
  status: z.enum(deliveryStatuses),
  attempts: z.number().int().min(0),
  lastStatusCode: z.number().int().nullable(),
  latencyMs: z.number().nullish(),
  nextAttemptAt: stamp.nullish(),
  createdAt: stamp,
  deliveredAt: stamp.nullable(),
});

export const PAY_MERCHANT_OPS_WEBHOOKS_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.list',
  kind: 'query',
  path: 'merchantOps.webhooks.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    status: z.enum(['active', 'disabled']).optional(),
    search: z.string().trim().min(1).max(500).optional(),
  }),
  output: payPageSchema(endpointSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.deliveries.list',
  kind: 'query',
  path: 'merchantOps.webhooks.deliveries.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    endpointId: id.optional(),
    status: z.enum(DELIVERY_STATUSES).optional(),
    from: iso.optional(),
    to: iso.optional(),
  }),
  output: payPageSchema(deliverySchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const EVIDENCE_KINDS = ['receipt', 'shipping_proof', 'customer_communication', 'terms_accepted', 'identity_check', 'other'] as const;

export const note = z.string().trim().min(1).max(2000);

export const TEAM_ROLES = ['admin', 'finance', 'developer', 'viewer'] as const;

export const markedSchema = z.object({ marked: z.number().int() });

export const PAY_MERCHANT_OPS_DISPUTES_UPLOAD_EVIDENCE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.uploadEvidence',
  kind: 'mutation',
  path: 'merchantOps.disputes.uploadEvidence',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({
    disputeId: z.string().trim().min(1).max(200),
    kind: z.enum(EVIDENCE_KINDS),
    fileName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().min(1).max(127),
    contentBase64: z.string().min(1).max(1_400_000),
    sha256: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/)
      .optional(),
    note: note.optional(),
  }),
  output: evidenceSchema,
  samples: [
    { verdict: 'accept', input: { disputeId: 'USDC', kind: 'receipt', fileName: 'USDC', contentType: 'USDC', contentBase64: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_INVITE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.invite',
  kind: 'mutation',
  path: 'merchantOps.team.invite',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({
    userId: z.string().trim().min(1).max(128).optional(),
    email: z.string().trim().min(1).max(254).optional(),
    role: z.enum(TEAM_ROLES),
    label: z.string().trim().min(1).max(120).optional(),
  }),
  output: memberSchema,
  samples: [
    { verdict: 'accept', input: { role: 'admin' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_CHANGE_ROLE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.changeRole',
  kind: 'mutation',
  path: 'merchantOps.team.changeRole',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ memberId: id, role: z.enum(TEAM_ROLES) }),
  output: memberSchema,
  samples: [
    { verdict: 'accept', input: { memberId: '11111111-1111-4111-8111-111111111111', role: 'admin' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_TEAM_REMOVE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.team.remove',
  kind: 'mutation',
  path: 'merchantOps.team.remove',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ memberId: id }),
  output: memberSchema,
  samples: [
    { verdict: 'accept', input: { memberId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_NOTIFICATIONS_MARK_READ = defineProcedure({
  ...base,
  name: 'pay.merchantOps.notifications.markRead',
  kind: 'mutation',
  path: 'merchantOps.notifications.markRead',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ notificationIds: z.array(id).min(1).max(200) }),
  output: markedSchema,
  samples: [
    { verdict: 'accept', input: { notificationIds: ['11111111-1111-4111-8111-111111111111'] } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_NOTIFICATIONS_MARK_ALL_READ = defineProcedure({
  ...base,
  name: 'pay.merchantOps.notifications.markAllRead',
  kind: 'mutation',
  path: 'merchantOps.notifications.markAllRead',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({}).strict(),
  output: markedSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const asset = z.string().min(1).max(16);

export const amount = decimalSchema.regex(/^\d+(\.\d{1,18})?$/);

export const disputeSummarySchema = z.object({
  total: z.number().int().min(0),
  byStatus: z.object({
    open: z.number().int(),
    contested: z.number().int(),
    accepted: z.number().int(),
    won: z.number().int(),
    lost: z.number().int(),
  }),
  amountAtRisk: z.array(z.object({ assetId: asset, amount })),
});

export const disputeStatuses = ['open', 'contested', 'accepted', 'won', 'lost'] as const;

export const disputeSchema = z.object({
  disputeId: z.string(),
  paymentId: z.string(),
  amount,
  assetId: asset,
  reasonCode: z.string().nullable(),
  status: z.enum(disputeStatuses),
  openedAt: timestamp,
  contestedAt: timestamp.nullable(),
  closedAt: timestamp.nullable(),
  responseDueAt: timestamp.nullable(),
  responseDueSource: z.literal('rail_event').nullable(),
  ledgerWire: z.enum(['posted', 'refused']),
  ledgerRefuseCode: z.string().nullable(),
  openingLedger: z.object({
    wire: z.enum(['posted', 'refused']),
    txId: z.string().nullable(),
    refuseCode: z.string().nullable(),
    refuseSocket: z.string().nullable(),
  }),
});

export const disputeDetailSchema = disputeSchema.extend({
  canRespond: z.boolean(),
  evidence: z.array(evidenceSchema),
  responses: z.array(
    z.object({
      responseId: z.string(),
      action: z.enum(['contest', 'accept_liability']),
      note: z.string().nullable(),
      resultingStatus: z.string(),
      evidenceCount: z.number().int(),
      respondedBy: z.string(),
      createdAt: timestamp,
    }),
  ),
  payment: z.object({ paymentId: z.string(), status: z.string(), assetId: asset, amount, createdAt: timestamp }).nullable(),
});

export const totalsSchema = z.object({ assetId: asset, capturedAmount: amount, refundedAmount: amount, paymentCount: z.number().int() });

export const customerSchema = z.object({
  customerRef: z.string(),
  paymentCount: z.number().int(),
  subscriptionCount: z.number().int(),
  mandateCount: z.number().int(),
  firstSeenAt: timestamp,
  lastSeenAt: timestamp,
  totals: z.array(totalsSchema),
});

export const customerDetailSchema = customerSchema.extend({
  recentPayments: z.array(z.object({ paymentId: z.string(), status: z.string(), assetId: asset, amount, createdAt: timestamp })),
});

export const disputeFundsSchema = z.object({
  disputeId: z.string(),
  assetId: asset,
  status: z.enum(['open', 'contested', 'accepted', 'won', 'lost']),
  disputed: amount,
  takenAtOpening: amount,
  openingBooked: z.boolean(),
  notYetTaken: amount,
  returned: amount,
  shortfall: amount.nullable(),
  shortfallRecovered: amount,
  fee: z.object({ state: z.literal('not_set'), note: z.string() }),
  ledgerTxIds: z.object({
    open: z.string().nullable(),
    shortfall: z.string().nullable(),
    won: z.string().nullable(),
    shortfallRecovered: z.string().nullable(),
  }),
});

export const PAY_MERCHANT_OPS_DISPUTES_SUMMARY = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.summary',
  kind: 'query',
  path: 'merchantOps.disputes.summary',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: disputeSummarySchema,
  outputChecks: { decimal_holds: { at: 'output.amountAtRisk[].amount', says: 'Expected an unsigned exact decimal string' } },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_DISPUTES_GET = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.get',
  kind: 'query',
  path: 'merchantOps.disputes.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ disputeId: z.string().trim().min(1).max(200) }),
  output: disputeDetailSchema,
  outputChecks: { decimal_holds: { at: ['output.amount', 'output.payment.amount'], says: 'Expected an unsigned exact decimal string' } },
  samples: [
    { verdict: 'accept', input: { disputeId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_DISPUTES_ADD_EVIDENCE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.addEvidence',
  kind: 'mutation',
  path: 'merchantOps.disputes.addEvidence',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({
    disputeId: z.string().trim().min(1).max(200),
    kind: z.enum(EVIDENCE_KINDS),
    fileName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().min(1).max(127),
    sizeBytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
    note: note.optional(),
  }),
  output: evidenceSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        disputeId: 'USDC',
        kind: 'receipt',
        fileName: 'USDC',
        contentType: 'USDC',
        sizeBytes: 0,
        sha256: '0000000000000000000000000000000000000000000000000000000000000000',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_DISPUTES_RESPOND = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.respond',
  kind: 'mutation',
  path: 'merchantOps.disputes.respond',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({
    requestId: id,
    disputeId: z.string().trim().min(1).max(200),
    action: z.enum(['contest', 'accept_liability']),
    note: note.optional(),
  }),
  output: disputeDetailSchema,
  outputChecks: { decimal_holds: { at: ['output.amount', 'output.payment.amount'], says: 'Expected an unsigned exact decimal string' } },
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', disputeId: 'USDC', action: 'contest' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_CUSTOMERS_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.customers.list',
  kind: 'query',
  path: 'merchantOps.customers.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    search: z.string().trim().min(1).max(200).optional(),
    seenAfter: iso.optional(),
    seenBefore: iso.optional(),
  }),
  output: z.object({ items: z.array(customerSchema), nextCursor: z.string().nullable() }),
  outputChecks: {
    decimal_holds: {
      at: ['output.items[].totals[].capturedAmount', 'output.items[].totals[].refundedAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_CUSTOMERS_GET = defineProcedure({
  ...base,
  name: 'pay.merchantOps.customers.get',
  kind: 'query',
  path: 'merchantOps.customers.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ customerRef: z.string().trim().min(1).max(200), recentPaymentsLimit: limitInput }),
  output: customerDetailSchema,
  outputChecks: {
    decimal_holds: {
      at: ['output.totals[].capturedAmount', 'output.totals[].refundedAmount', 'output.recentPayments[].amount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: { customerRef: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_DISPUTES_FUNDS = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.funds',
  kind: 'query',
  path: 'merchantOps.disputes.funds',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ disputeId: z.string().trim().min(1).max(200) }),
  output: disputeFundsSchema,
  outputChecks: {
    decimal_holds: {
      at: [
        'output.disputed',
        'output.takenAtOpening',
        'output.notYetTaken',
        'output.returned',
        'output.shortfall',
        'output.shortfallRecovered',
      ],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: { disputeId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const INVOICE_STATUSES = ['draft', 'sent', 'void', 'paid'] as const;

export const invoiceStatuses = ['draft', 'sent', 'paid', 'void'] as const;

export const signedDecimal = z.string().regex(/^-?\d+(\.\d{1,18})?$/);

export const invoiceLineSchema = z.object({
  kind: z.enum(['charge', 'credit']),
  description: z.string(),
  quantity: amount,
  unitAmount: amount,
  amount: signedDecimal,
});

export const invoiceSchema = z.object({
  id,
  status: z.enum(invoiceStatuses),
  assetId: asset,
  amount,
  customerRef: z.string().nullable(),
  customerEmail: z.string().nullable(),
  description: z.string().nullable(),
  dueAt: timestamp.nullable(),
  lineItems: z.array(invoiceLineSchema),
  paymentLinkId: z.string().nullable(),
  paymentId: z.string().nullable(),
  sentAt: timestamp.nullable(),
  voidedAt: timestamp.nullable(),
  paidAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const invoiceLinkSchema = z.object({
  id: z.string(),
  prefix: z.string(),
  expiresAt: timestamp.nullable(),
  maxUses: z.number().int().nullable(),
  token: z.string().nullable(),
  alreadyIssued: z.boolean(),
});

export const invoiceSentSchema = z.object({ invoice: invoiceSchema, paymentLink: invoiceLinkSchema.nullable() });

export const permissionCatalogueSchema = z.object({
  roles: z.array(
    z.object({
      role: memberRoleSchema,
      builtIn: z.literal(true),
      editable: z.literal(false),
      description: z.string(),
      grants: z.array(z.string()),
    }),
  ),
  areas: z.array(
    z.object({
      area: z.string(),
      permissions: z.array(
        z.object({
          key: z.string(),
          area: z.string(),
          kind: z.enum(['read', 'write']),
          requires: z.array(z.string()),
          heldBy: z.array(memberRoleSchema),
          unheld: z.boolean(),
        }),
      ),
    }),
  ),
});

export const MERCHANT_WEBHOOK_EVENT_TYPES = ['payment.authorized', 'payment.captured', 'payment.refunded', 'payment.failed'] as const;

export const createdEndpointSchema = z.object({ endpoint: endpointSchema, secret: z.string() });

export const rotatedEndpointSchema = z.object({ endpoint: endpointSchema, secret: z.string().nullable(), rotated: z.boolean() });

export const retriedSchema = z.object({ retried: z.boolean(), delivery: deliverySchema });

export const recoveredSchema = z.object({ recovered: z.boolean(), queued: z.number().int().min(0) });

export const PAY_MERCHANT_OPS_INVOICES_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.invoices.list',
  kind: 'query',
  path: 'merchantOps.invoices.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    status: z.enum(INVOICE_STATUSES).optional(),
    assetId: assetIdIn.optional(),
    search: z.string().trim().min(1).max(200).optional(),
    from: iso.optional(),
    to: iso.optional(),
  }),
  output: z.object({ items: z.array(invoiceSchema), nextCursor: z.string().nullable() }),
  outputChecks: {
    decimal_holds: {
      at: ['output.items[].amount', 'output.items[].lineItems[].quantity', 'output.items[].lineItems[].unitAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_INVOICES_GET = defineProcedure({
  ...base,
  name: 'pay.merchantOps.invoices.get',
  kind: 'query',
  path: 'merchantOps.invoices.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ invoiceId: id }),
  output: invoiceSchema,
  outputChecks: {
    decimal_holds: {
      at: ['output.amount', 'output.lineItems[].quantity', 'output.lineItems[].unitAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: { invoiceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_INVOICES_CREATE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.invoices.create',
  kind: 'mutation',
  path: 'merchantOps.invoices.create',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({
    requestId: id,
    assetId: assetIdIn,
    amount: z.string().trim().min(1).max(80),
    customerRef: z.string().trim().min(1).max(200).optional(),
    customerEmail: z.string().trim().min(3).max(254).optional(),
    description: z.string().trim().min(1).max(2000).optional(),
    dueAt: iso.optional(),
    lineItems: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(500),
            quantity: z.string().trim().min(1).max(80),
            unitAmount: z.string().trim().min(1).max(80),
            kind: z.enum(['charge', 'credit']).default('charge'),
          })
          .strict(),
      )
      .max(40)
      .optional(),
  }),
  output: invoiceSchema,
  outputChecks: {
    decimal_holds: {
      at: ['output.amount', 'output.lineItems[].quantity', 'output.lineItems[].unitAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC', amount: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_INVOICES_SEND = defineProcedure({
  ...base,
  name: 'pay.merchantOps.invoices.send',
  kind: 'mutation',
  path: 'merchantOps.invoices.send',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ requestId: id, invoiceId: id }),
  output: invoiceSentSchema,
  outputChecks: {
    decimal_holds: {
      at: ['output.invoice.amount', 'output.invoice.lineItems[].quantity', 'output.invoice.lineItems[].unitAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', invoiceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_INVOICES_REISSUE_LINK = defineProcedure({
  ...base,
  name: 'pay.merchantOps.invoices.reissueLink',
  kind: 'mutation',
  path: 'merchantOps.invoices.reissueLink',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ requestId: id, invoiceId: id }),
  output: invoiceSentSchema,
  outputChecks: {
    decimal_holds: {
      at: ['output.invoice.amount', 'output.invoice.lineItems[].quantity', 'output.invoice.lineItems[].unitAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', invoiceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_INVOICES_VOID = defineProcedure({
  ...base,
  name: 'pay.merchantOps.invoices.void',
  kind: 'mutation',
  path: 'merchantOps.invoices.void',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ requestId: id, invoiceId: id }),
  output: invoiceSchema,
  outputChecks: {
    decimal_holds: {
      at: ['output.amount', 'output.lineItems[].quantity', 'output.lineItems[].unitAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', invoiceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_INVOICES_MARK_PAID_BY_PAYMENT = defineProcedure({
  ...base,
  name: 'pay.merchantOps.invoices.markPaidByPayment',
  kind: 'mutation',
  path: 'merchantOps.invoices.markPaidByPayment',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ requestId: id, invoiceId: id, paymentId: id }),
  output: invoiceSchema,
  outputChecks: {
    decimal_holds: {
      at: ['output.amount', 'output.lineItems[].quantity', 'output.lineItems[].unitAmount'],
      says: 'Expected an unsigned exact decimal string',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        invoiceId: '11111111-1111-4111-8111-111111111111',
        paymentId: '11111111-1111-4111-8111-111111111111',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_PERMISSIONS_CATALOGUE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.permissions.catalogue',
  kind: 'query',
  path: 'merchantOps.permissions.catalogue',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: permissionCatalogueSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_CREATE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.create',
  kind: 'mutation',
  path: 'merchantOps.webhooks.create',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({
    url: z.string().trim().min(1).max(2048),
    eventTypes: z
      .array(z.string().trim().min(1).max(100))
      .max(MERCHANT_WEBHOOK_EVENT_TYPES.length * 2)
      .optional(),
  }),
  output: createdEndpointSchema,
  samples: [
    { verdict: 'accept', input: { url: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_UPDATE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.update',
  kind: 'mutation',
  path: 'merchantOps.webhooks.update',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ endpointId: id, url: z.string().trim().min(1).max(2048) }),
  output: endpointSchema,
  samples: [
    { verdict: 'accept', input: { endpointId: '11111111-1111-4111-8111-111111111111', url: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_DISABLE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.disable',
  kind: 'mutation',
  path: 'merchantOps.webhooks.disable',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ endpointId: id }),
  output: endpointSchema,
  samples: [
    { verdict: 'accept', input: { endpointId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_ENABLE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.enable',
  kind: 'mutation',
  path: 'merchantOps.webhooks.enable',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ endpointId: id }),
  output: endpointSchema,
  samples: [
    { verdict: 'accept', input: { endpointId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_ROTATE_SECRET = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.rotateSecret',
  kind: 'mutation',
  path: 'merchantOps.webhooks.rotateSecret',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ endpointId: id, requestId: id, overlapSeconds: z.number().int().min(0).max(31_536_000).optional() }),
  output: rotatedEndpointSchema,
  samples: [
    { verdict: 'accept', input: { endpointId: '11111111-1111-4111-8111-111111111111', requestId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_RETRY = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.deliveries.retry',
  kind: 'mutation',
  path: 'merchantOps.webhooks.deliveries.retry',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ requestId: id, deliveryId: id }),
  output: retriedSchema,
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', deliveryId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_RECOVER = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.deliveries.recover',
  kind: 'mutation',
  path: 'merchantOps.webhooks.deliveries.recover',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: z.object({ requestId: id, endpointId: id, since: iso }),
  output: recoveredSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        endpointId: '11111111-1111-4111-8111-111111111111',
        since: '2026-01-01T00:00:00.000Z',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_DISPUTES_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantOps.disputes.list',
  kind: 'query',
  path: 'merchantOps.disputes.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    limit: limitInput,
    cursor: cursorInput,
    status: z.enum(['open', 'contested', 'accepted', 'won', 'lost']).optional(),
    paymentId: id.optional(),
    search: z.string().trim().min(1).max(200).optional(),
    from: iso.optional(),
    to: iso.optional(),
    dueAfter: iso.optional(),
    dueBefore: iso.optional(),
    deadline: z.enum(['set', 'unset']).optional(),
  }),
  output: z.object({ items: z.array(disputeSchema), nextCursor: z.string().nullable() }),
  outputChecks: { decimal_holds: { at: 'output.items[].amount', says: 'Expected an unsigned exact decimal string' } },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_OPS_WEBHOOKS_CATALOGUE = defineProcedure({
  ...base,
  name: 'pay.merchantOps.webhooks.catalogue',
  kind: 'query',
  path: 'merchantOps.webhooks.catalogue',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: webhookCatalogueSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
