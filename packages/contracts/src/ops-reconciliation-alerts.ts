import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import {
  reconciliationAssetEvidenceSchema,
  reconciliationControlRunSchema,
  reconciliationSeveritySetSchema,
} from './ledger-reconciliation.js';

export const OPS_ALERT_FORBIDDEN = 'ops.alert_forbidden' as const;
export const OPS_ALERT_NOT_FOUND = 'ops.alert_not_found' as const;
export const OPS_ALERT_STATE_ILLEGAL = 'ops.alert_state_illegal' as const;
export const OPS_ALERT_REPEAT_UNSET = 'ops.alert_repeat_unset' as const;
export const OPS_ALERT_SOURCE_UNAVAILABLE = 'ops.alert_source_unavailable' as const;
export const OPS_ALERT_NOTE_REQUIRED = 'ops.alert_note_required' as const;
export const OPS_ALERT_SNOOZE_END_INVALID = 'ops.alert_snooze_end_invalid' as const;

export const OPS_RESOLVE_TRANSACTION_NOT_FOUND = 'ops.resolve_transaction_not_found' as const;
export const OPS_RESOLVE_NOTE_REQUIRED = 'ops.resolve_note_required' as const;
export const OPS_RESOLVE_LEDGER_UNAVAILABLE = 'ops.resolve_ledger_unavailable' as const;

export const OPS_ALERT_ACCEPT_ACTION = 'ops.reconciliation_alert.accept' as const;
export const OPS_ALERT_CORRECTIVE_MAX = 20;

export const OPS_ALERT_KINDS = ['reconciliation'] as const;
export const OPS_ALERT_CAUSES = ['fail', 'error'] as const;
export const OPS_ALERT_TEAMS = ['finance', 'platform'] as const;
export const OPS_ALERT_RESOLUTIONS = ['fixed', 'auto'] as const;
export const OPS_ALERT_RECORD_STATES = ['open', 'acknowledged', 'resolved', 'accepted'] as const;
export const OPS_ALERT_NOTICE_OUTCOMES = ['sent', 'not_due', 'repeat_unset', 'snoozed'] as const;
export const OPS_ALERT_TIMELINE_KINDS = [
  'opened',
  'repeated',
  'acknowledged',
  'snoozed',
  'unsnoozed',
  'resolved',
  'accepted',
  'reopened',
] as const;

export const OPS_ALERT_LIST_MAX = 200;

const isoSchema = z.string().datetime({ offset: true });
const keySchema = z.string().min(8).max(200);

export const opsAlertSnoozeSchema = z
  .object({
    id: z.string().uuid(),
    startsAt: isoSchema,
    endsAt: isoSchema,
    by: z.string().min(1),
    reason: z.string().nullable(),
    expiredAt: isoSchema.nullable(),
  })
  .strict();
export type OpsAlertSnooze = z.infer<typeof opsAlertSnoozeSchema>;

export const opsAlertSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(OPS_ALERT_KINDS),
    state: z.enum(OPS_ALERT_RECORD_STATES),
    cause: z.enum(OPS_ALERT_CAUSES),
    team: z.enum(OPS_ALERT_TEAMS),
    error: z
      .object({ code: z.string().min(1), phase: z.string().min(1).nullable() })
      .strict()
      .nullable(),
    controlId: z.string().uuid(),
    assetId: assetIdSchema.nullable(),
    periodStart: isoSchema,
    periodEnd: isoSchema,
    severity: reconciliationSeveritySetSchema,
    occurrences: z.number().int().min(1),
    firstSeen: isoSchema,
    lastSeen: isoSchema,
    evidence: z
      .object({
        run: reconciliationControlRunSchema.pick({
          id: true,
          status: true,
          asOf: true,
          readAt: true,
          sources: true,
          outsideSide: true,
          periodStart: true,
          periodEnd: true,
        }),
        finishedAt: isoSchema,
        asset: reconciliationAssetEvidenceSchema.nullable(),
      })
      .strict(),
    acknowledged: z
      .object({ by: z.string().min(1), at: isoSchema, note: z.string().min(1) })
      .strict()
      .nullable(),
    snooze: opsAlertSnoozeSchema.nullable(),
    resolved: z
      .object({
        resolution: z.enum(OPS_ALERT_RESOLUTIONS),
        by: z.string().min(1),
        at: isoSchema,
        correctiveTxIds: z.array(z.string().guid()).max(OPS_ALERT_CORRECTIVE_MAX),
        passingRunId: z.string().uuid().nullable(),
        note: z.string().nullable(),
      })
      .strict()
      .nullable(),
    accepted: z
      .object({
        requestedBy: z.string().min(1),
        approvedBy: z.string().min(1),
        at: isoSchema,
        note: z.string().min(1),
        evidenceHash: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict()
      .nullable(),
    notices: z
      .object({
        sent: z.number().int().nonnegative(),
        lastSentAt: isoSchema.nullable(),
        repeat: z.union([
          z.object({ status: z.literal('set'), seconds: z.number().int().nonnegative(), nextDueAt: isoSchema.nullable() }).strict(),
          z.object({ status: z.literal('unset'), code: z.literal(OPS_ALERT_REPEAT_UNSET) }).strict(),
        ]),
        outside: z.object({ email: z.literal('vendor.email'), push: z.literal('vendor.push') }).strict(),
      })
      .strict(),
    version: z.number().int().min(1),
  })
  .strict();
export type OpsAlert = z.infer<typeof opsAlertSchema>;

export const opsAlertTimelineEntrySchema = z
  .object({
    id: z.string().regex(/^[1-9]\d*$/),
    at: isoSchema,
    kind: z.enum(OPS_ALERT_TIMELINE_KINDS),
    actor: z.string().min(1),
    note: z.string().nullable(),
    runId: z.string().uuid().nullable(),
    notice: z.enum(OPS_ALERT_NOTICE_OUTCOMES).nullable(),
    snoozeId: z.string().uuid().nullable(),
    txIds: z.array(z.string().guid()),
  })
  .strict();
export type OpsAlertTimelineEntry = z.infer<typeof opsAlertTimelineEntrySchema>;

export const opsAlertSourceSchema = z.union([
  z.object({ status: z.literal('ok'), readAt: isoSchema }).strict(),
  z.object({ status: z.literal('never_read') }).strict(),
  z
    .object({
      status: z.literal('unavailable'),
      code: z.literal(OPS_ALERT_SOURCE_UNAVAILABLE),
      message: z.string(),
      since: isoSchema,
      lastOkAt: isoSchema.nullable(),
    })
    .strict(),
]);
export type OpsAlertSource = z.infer<typeof opsAlertSourceSchema>;

export const opsAlertCursorSchema = z.object({ lastSeen: isoSchema, id: z.string().uuid() }).strict();
export type OpsAlertCursor = z.infer<typeof opsAlertCursorSchema>;

export const opsAlertListInputSchema = z
  .object({
    after: opsAlertCursorSchema.nullable(),
    limit: z.number().int().min(1).max(OPS_ALERT_LIST_MAX),
    state: z.enum(OPS_ALERT_RECORD_STATES).optional(),
  })
  .strict();
export type OpsAlertListInput = z.infer<typeof opsAlertListInputSchema>;

export const opsAlertListSchema = z
  .object({
    source: opsAlertSourceSchema,
    alerts: z.array(opsAlertSchema),
    next: opsAlertCursorSchema.nullable(),
  })
  .strict();
export type OpsAlertList = z.infer<typeof opsAlertListSchema>;

export const opsAlertGetInputSchema = z.object({ alertId: z.string().uuid() }).strict();
export const opsAlertDetailSchema = z
  .object({
    source: opsAlertSourceSchema,
    alert: opsAlertSchema,
    timeline: z.array(opsAlertTimelineEntrySchema),
    snoozes: z.array(opsAlertSnoozeSchema),
  })
  .strict();
export type OpsAlertDetail = z.infer<typeof opsAlertDetailSchema>;

export const opsAlertAcknowledgeInputSchema = z
  .object({ alertId: z.string().uuid(), note: z.string().max(1000), idempotencyKey: keySchema })
  .strict();
export type OpsAlertAcknowledgeInput = z.infer<typeof opsAlertAcknowledgeInputSchema>;

export const opsAlertSnoozeInputSchema = z
  .object({ alertId: z.string().uuid(), endsAt: isoSchema, reason: z.string().max(500).optional(), idempotencyKey: keySchema })
  .strict();
export type OpsAlertSnoozeInput = z.infer<typeof opsAlertSnoozeInputSchema>;

export const opsAlertUnsnoozeInputSchema = z.object({ alertId: z.string().uuid(), idempotencyKey: keySchema }).strict();
export type OpsAlertUnsnoozeInput = z.infer<typeof opsAlertUnsnoozeInputSchema>;

export const opsAlertResolveInputSchema = z
  .object({
    alertId: z.string().uuid(),
    correctiveTxIds: z.array(z.string().guid()).min(1).max(OPS_ALERT_CORRECTIVE_MAX),
    note: z.string().max(1000).optional(),
    idempotencyKey: keySchema,
  })
  .strict();
export type OpsAlertResolveInput = z.infer<typeof opsAlertResolveInputSchema>;

export const opsAlertAcceptInputSchema = z
  .object({
    alertId: z.string().uuid(),
    note: z.string().max(500),
    evidenceHash: z.string().regex(/^[0-9a-f]{64}$/),
    approvalId: z.string().min(1).max(200),
    operationId: z.string().min(1).max(200),
  })
  .strict();
export type OpsAlertAcceptInput = z.infer<typeof opsAlertAcceptInputSchema>;

export function opsAlertEvidenceCanonical(evidence: unknown): string {
  const parsed = opsAlertSchema.shape.evidence.parse(evidence);
  return JSON.stringify({ periodStart: parsed.run.periodStart, periodEnd: parsed.run.periodEnd, asset: parsed.asset });
}

export function opsAlertAcceptFields(alertId: string, note: string, evidenceHash: string) {
  return { targetId: `reconciliation-alert:${alertId}`, note, evidenceHash };
}

export const opsPlatformIncidentSchema = z
  .object({
    eventKey: z.string().min(1),
    team: z.literal('platform'),
    errorCode: z.string().min(1),
    phase: z.string().min(1),
    consecutiveIncomplete: z.number().int().min(1),
    ledgerRunId: z.string().nullable(),
    occurredAt: isoSchema,
    receivedAt: isoSchema,
  })
  .strict();
export type OpsPlatformIncident = z.infer<typeof opsPlatformIncidentSchema>;

export const opsPlatformIncidentsInputSchema = z.object({ limit: z.number().int().min(1).max(OPS_ALERT_LIST_MAX) }).strict();
export const opsPlatformIncidentsSchema = z
  .object({
    bus: z.enum(['attached', 'detached']),
    incidents: z.array(opsPlatformIncidentSchema),
  })
  .strict();
export type OpsPlatformIncidents = z.infer<typeof opsPlatformIncidentsSchema>;

export const opsReconciliationPeriodsInputSchema = z
  .object({ controlId: z.string().uuid().optional(), limit: z.number().int().min(1).max(OPS_ALERT_LIST_MAX) })
  .strict();
export type OpsReconciliationPeriodsInput = z.infer<typeof opsReconciliationPeriodsInputSchema>;

export const opsReconciliationPeriodSchema = z
  .object({
    controlId: z.string().uuid(),
    periodStart: isoSchema,
    periodEnd: isoSchema,
    evaluations: z.number().int().min(1),
    lastRunId: z.string().uuid(),
    lastStatus: reconciliationControlRunSchema.shape.status,
    open: z.number().int().nonnegative(),
    acknowledged: z.number().int().nonnegative(),
    green: z.boolean(),
  })
  .strict();
export type OpsReconciliationPeriod = z.infer<typeof opsReconciliationPeriodSchema>;

export const opsReconciliationPeriodsSchema = z
  .object({ source: opsAlertSourceSchema, periods: z.array(opsReconciliationPeriodSchema) })
  .strict();
export type OpsReconciliationPeriods = z.infer<typeof opsReconciliationPeriodsSchema>;

export const NOTIFY_RECON_ALERT_FEED_KINDS = [
  'opened',
  'acknowledged',
  'snoozed',
  'unsnoozed',
  'reopened',
  'resolved',
  'accepted',
] as const;
export const notifyReconAlertFeedInputSchema = z.object({ alertId: z.string().guid() }).strict();
export const notifyReconAlertFeedEntrySchema = z
  .object({
    eventKey: z.string().min(1),
    alertId: z.string(),
    sequence: z.number().int().min(1),
    kind: z.enum(NOTIFY_RECON_ALERT_FEED_KINDS),
    team: z.enum(['finance', 'platform']).nullable(),
    state: z.enum(['open', 'acknowledged', 'snoozed', 'resolved', 'accepted']),
    actor: z.string(),
    occurredAt: z.string(),
    receivedAt: z.string(),
  })
  .strict();
export type NotifyReconAlertFeedEntry = z.infer<typeof notifyReconAlertFeedEntrySchema>;
export const notifyReconAlertFeedSchema = z
  .object({
    alertId: z.string(),
    bus: z.enum(['attached', 'detached']),
    entries: z.array(notifyReconAlertFeedEntrySchema),
  })
  .strict();
export type NotifyReconAlertFeed = z.infer<typeof notifyReconAlertFeedSchema>;
