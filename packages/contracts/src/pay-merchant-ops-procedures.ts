import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const timestamp = z.string().datetime({ offset: true });

export const iso = z.string().datetime({ offset: true });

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

export const stamp = z.string().datetime({ offset: true });

export const policySchema = z.object({
  endpointCap: z.number().int().nullable(),
  overlapMaxSeconds: z.number().int().nullable(),
  resendWindowSeconds: z.number().int().nullable(),
  retryScheduleSeconds: z.array(z.number().int()).nullable(),
  resendRate: z.object({ maxPerWindow: z.number().int(), windowMs: z.number().int() }).nullable(),
});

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

export const note = z.string().trim().min(1).max(2000);

export const TEAM_ROLES = ['admin', 'finance', 'developer', 'viewer'] as const;

export const asset = z.string().min(1).max(16);

export const amount = decimalSchema.regex(/^\d+(\.\d{1,18})?$/);

export const signedDecimal = z.string().regex(/^-?\d+(\.\d{1,18})?$/);
