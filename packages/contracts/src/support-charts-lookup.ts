import { z } from 'zod';
import type { ServiceName } from './service-keys.js';
import { deskLayoutSchema } from './desk-layouts-preferences.js';

export const SUPPORT_CHARTS_ALERTS_PROCEDURE = 'supportCharts.alerts' as const;
export const SUPPORT_DESK_LAYOUTS_PATH = '/internal/desk-layouts/:userId' as const;
export const supportDeskLayoutsPath = (userId: string): string => `/internal/desk-layouts/${encodeURIComponent(userId)}`;
export const SUPPORT_CHARTS_READERS: readonly ServiceName[] = ['svc-support'];

export const SUPPORT_CHARTS_ALERTS_MAX = 100;
export const SUPPORT_CHARTS_HISTORY_MAX = 100;

const at = z.string().datetime({ offset: true });
const decimal = z.string().min(1).max(64);
const condition = z.enum(['crossing', 'crossing_up', 'crossing_down', 'greater_than', 'less_than']);

export const supportChartsAlertSchema = z
  .object({
    id: z.string().guid(),
    marketId: z.string().min(1),
    kind: z.enum(['price', 'funding', 'liquidation_proximity', 'whale']),
    condition,
    targetPrice: decimal,
    status: z.enum(['active', 'fired', 'cancelled', 'expired', 'stopped']),
    name: z.string().nullable(),
    source: z.enum(['mark', 'bid', 'ask', 'last']),
    frequency: z.enum(['once', 'every_crossing']),
    fireCount: z.number().int().min(0),
    createdAt: at,
    firedAt: at.nullable(),
    lastFiredAt: at.nullable(),
    expiresAt: at.nullable(),
  })
  .strict();
export type SupportChartsAlert = z.infer<typeof supportChartsAlertSchema>;

export const supportChartsTriggerSchema = z
  .object({
    alertId: z.string().guid(),
    seq: z.number().int().min(1),
    marketId: z.string().min(1),
    condition,
    targetPrice: decimal,
    markPrice: decimal,
    firedAt: at,
  })
  .strict();
export type SupportChartsTrigger = z.infer<typeof supportChartsTriggerSchema>;

export const supportChartsHistorySchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('read'),
      retentionDays: z.number().int().positive(),
      items: z.array(supportChartsTriggerSchema),
      more: z.boolean(),
    })
    .strict(),
  z.object({ status: z.literal('unread'), reason: z.literal('retention_unset') }).strict(),
]);
export type SupportChartsHistory = z.infer<typeof supportChartsHistorySchema>;

export const supportChartsAlertsReadSchema = z
  .object({
    userId: z.string().guid(),
    alerts: z.array(supportChartsAlertSchema),
    more: z.boolean(),
    history: supportChartsHistorySchema,
  })
  .strict();
export type SupportChartsAlertsRead = z.infer<typeof supportChartsAlertsReadSchema>;
export const supportChartsAlertsInputSchema = z.object({ userId: z.string().guid() }).strict();

export const supportDeskLayoutsReadSchema = z
  .object({
    userId: z.string().guid(),
    layouts: z.array(deskLayoutSchema),
    active: z.string().nullable(),
  })
  .strict();
export type SupportDeskLayoutsRead = z.infer<typeof supportDeskLayoutsReadSchema>;

const unread = z.object({ status: z.literal('unread'), reason: z.enum(['plane_dark', 'unwired']) }).strict();

export const supportChartsLookupInputSchema = z.object({ ticketId: z.string().guid() }).strict();
export type SupportChartsLookupInput = z.infer<typeof supportChartsLookupInputSchema>;

export const supportChartsLookupSchema = z
  .object({
    ticketId: z.string().guid(),
    audit: z.object({ sequence: z.number().int().positive(), agentId: z.string().guid(), customerId: z.string().guid(), at }).strict(),
    alerts: z.discriminatedUnion('status', [
      z
        .object({
          status: z.literal('read'),
          items: z.array(supportChartsAlertSchema),
          more: z.boolean(),
          history: supportChartsHistorySchema,
        })
        .strict(),
      unread,
    ]),
    layouts: z.discriminatedUnion('status', [
      z.object({ status: z.literal('read'), items: z.array(deskLayoutSchema), active: z.string().nullable() }).strict(),
      unread,
    ]),
  })
  .strict();
export type SupportChartsLookup = z.infer<typeof supportChartsLookupSchema>;

export const chartsLookupNote = (customerId: string): string => `customer:${customerId}`;
