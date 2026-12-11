import { z } from 'zod';

export const OPS_ALERT_THRESHOLD_UNSET = 'ops.alert_threshold_unset' as const;
export const OPS_ALERT_INTERVAL_UNSET = 'ops.alert_interval_unset' as const;
export const OPS_ALERT_LABELS_DUPLICATE = 'ops.alert_labels_duplicate' as const;
export const OPS_ALERT_FORBIDDEN = 'ops.alert_forbidden' as const;
export const OPS_ALERT_SIGNAL_UNKNOWN = 'ops.alert_signal_unknown' as const;
export const OPS_ALERT_HISTORY_RETENTION_UNSET = 'ops.alert_history_retention_unset' as const;

export const OPS_ALERT_REFUSAL_CODES = [
  OPS_ALERT_THRESHOLD_UNSET,
  OPS_ALERT_INTERVAL_UNSET,
  OPS_ALERT_LABELS_DUPLICATE,
  OPS_ALERT_FORBIDDEN,
  OPS_ALERT_SIGNAL_UNKNOWN,
  OPS_ALERT_HISTORY_RETENTION_UNSET,
] as const;
export type OpsAlertRefusalCode = (typeof OPS_ALERT_REFUSAL_CODES)[number];

export const OPS_ALERT_STATES = ['normal', 'pending', 'firing'] as const;
export type OpsAlertState = (typeof OPS_ALERT_STATES)[number];

export const OPS_ALERT_HEALTH = ['ok', 'error', 'no_data'] as const;
export type OpsAlertHealth = (typeof OPS_ALERT_HEALTH)[number];

export const OPS_ALERT_UNHEALTHY_HANDLING = ['alerting', 'keep_last', 'normal'] as const;
export type OpsAlertUnhealthyHandling = (typeof OPS_ALERT_UNHEALTHY_HANDLING)[number];

export const OPS_ALERT_OPERATORS = ['gt', 'gte', 'lt', 'lte', 'eq'] as const;
export type OpsAlertOperator = (typeof OPS_ALERT_OPERATORS)[number];

const labelKey = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, 'label names are lowercase letters, digits and underscores');
const labelValue = z.string().min(1).max(200);
export const opsAlertLabelsSchema = z.record(labelKey, labelValue).refine((l) => Object.keys(l).length <= 20, {
  message: 'at most 20 labels',
});

const decimalString = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'threshold is a decimal string');

export const opsAlertConditionSchema = z.object({
  operator: z.enum(OPS_ALERT_OPERATORS),
  threshold: decimalString,
});

const panelToken = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const opsAlertAnnotationsSchema = z
  .object({
    summary: z.string().min(1).max(500).optional(),
    runbookUrl: z
      .string()
      .url()
      .max(500)
      .refine((u) => u.startsWith('https://'), { message: 'runbook link is an https address' })
      .optional(),
    dashboardUid: panelToken.optional(),
    panelId: panelToken.optional(),
  })
  .superRefine((ann, ctx) => {
    if ((ann.dashboardUid === undefined) === (ann.panelId === undefined)) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'ops.panel_link_incomplete — a panel link needs both the dashboard and the panel',
      path: ann.dashboardUid === undefined ? ['dashboardUid'] : ['panelId'],
    });
  });

const ruleName = z.string().trim().min(1).max(120);
const ruleFolder = z.string().trim().min(1).max(80);

export const opsAlertRuleDraftSchema = z.object({
  name: ruleName,
  folder: ruleFolder,
  group: ruleFolder,
  signal: z.string().trim().min(1).max(120),
  condition: z.object({ operator: z.enum(OPS_ALERT_OPERATORS), threshold: decimalString.optional() }),
  intervalSeconds: z.number().int().min(1).optional(),
  pendingSeconds: z.number().int().min(0).optional(),
  labels: opsAlertLabelsSchema.default({}),
  annotations: opsAlertAnnotationsSchema.default({}),
  noData: z.enum(OPS_ALERT_UNHEALTHY_HANDLING).default('alerting'),
  execError: z.enum(OPS_ALERT_UNHEALTHY_HANDLING).default('alerting'),
  reason: z.string().trim().min(1).max(500),
});
export type OpsAlertRuleDraft = z.infer<typeof opsAlertRuleDraftSchema>;

export const opsAlertRuleSchema = z.object({
  id: z.string().guid(),
  name: ruleName,
  folder: ruleFolder,
  group: ruleFolder,
  signal: z.string().min(1),
  condition: opsAlertConditionSchema,
  intervalSeconds: z.number().int().min(1),
  pendingSeconds: z.number().int().min(0),
  labels: opsAlertLabelsSchema,
  annotations: opsAlertAnnotationsSchema,
  noData: z.enum(OPS_ALERT_UNHEALTHY_HANDLING),
  execError: z.enum(OPS_ALERT_UNHEALTHY_HANDLING),
  paused: z.boolean(),
  version: z.number().int().min(1),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  retiredAt: z.string().datetime({ offset: true }).nullable(),
});
export type OpsAlertRule = z.infer<typeof opsAlertRuleSchema>;

export function opsAlertBusinessKey(kind: 'opened' | 'resolved', ruleId: string, instance: string, epoch: number): string {
  return `ops:alert:${kind}:${ruleId}:${instance}:${epoch}`;
}
