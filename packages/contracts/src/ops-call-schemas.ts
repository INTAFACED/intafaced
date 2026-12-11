import { z } from 'zod';
import { OPS_ALERT_STATES, OPS_ALERT_HEALTH, opsAlertRuleSchema } from './ops-alert-rules.js';

export const OPS_RESTORE_ARCHIVE_UNCONFIGURED = 'ops.restore_archive_unconfigured' as const;

export const OPS_RESTORE_ARCHIVE_UNPROBED = 'ops.restore_archive_unprobed' as const;

export const OPS_RESTORE_STORAGE_UNCONFIGURED = 'ops.restore_storage_unconfigured' as const;

export const cursorSchema = z.string().min(1).max(600);

export const rule = opsAlertRuleSchema;

export const stateSchema = z.object({
  instance: z.string(),
  state: z.enum(OPS_ALERT_STATES),
  health: z.enum(OPS_ALERT_HEALTH),
  epoch: z.number().int(),
  pendingSince: z.string().nullable(),
  firingSince: z.string().nullable(),
  lastEvaluatedAt: z.string(),
  lastValue: z.string().nullable(),
  lastCode: z.string().nullable(),
  kept: z.boolean(),
});
