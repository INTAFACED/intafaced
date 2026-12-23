import { z } from 'zod';
import { waitSchema } from './alert-wait.js';

const date = z.string().datetime({ offset: true });

export const notificationSchema = z.object({
  id: z.string().guid(),
  userId: z.string(),
  kind: z.string(),
  titleKey: z.string(),
  bodyKey: z.string(),
  title: z.string(),
  body: z.string(),
  params: z.record(z.string(), z.unknown()),
  href: z.string().nullable(),
  severity: z.enum(['info', 'action', 'critical']),
  readAt: date.nullable(),
  createdAt: date,
});

export const notifyOutOfAppSchema = z.enum(['email', 'push', 'sms']);
export const notifyPrefsSchema = z.array(z.object({ channel: notifyOutOfAppSchema, muted: z.boolean() })).max(3);
export const notifyDeliverySchema = z.object({
  channel: z.enum(['inapp', 'email', 'push', 'sms']),
  status: z.enum(['pending', 'accepted', 'refused', 'failed', 'abandoned']),
  attempts: z.number().int().nonnegative(),
  attemptedAt: z.string().nullable(),
  acceptedAt: z.string().nullable(),
  refusalCode: z.string().nullable(),
});

export const CATEGORY_IDS = ['security', 'orders', 'price_alerts', 'promotions', 'news', 'status'] as const;
export const CATEGORY_CHANNELS = ['in_app', 'email', 'push', 'sms'] as const;
export const categoryRowSchema = z.object({
  category: z.enum(CATEGORY_IDS),
  channel: z.enum(CATEGORY_CHANNELS),
  enabled: z.boolean(),
  locked: z.boolean(),
  configured: z.boolean(),
  notConnected: z.enum(['vendor.email', 'vendor.push', 'vendor.sms']).nullable(),
});
export const categoryRowsSchema = z.array(categoryRowSchema).max(64);
export const setCategoryPrefReplySchema = z.object({ rows: categoryRowsSchema, locked: z.boolean() });

export const alertMarketSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ours'), marketId: z.string().min(1).max(64) }),
  z.object({
    kind: z.literal('venue'),
    symbol: z
      .string()
      .min(1)
      .max(80)
      .regex(/^(?:[a-z0-9]{1,15}:)?[A-Za-z0-9][A-Za-z0-9/._-]{0,63}$/),
  }),
]);
export type AlertMarket = z.infer<typeof alertMarketSchema>;

export const ALERT_KINDS = ['price', 'funding', 'liquidation_proximity', 'whale'] as const;
export const ALERT_CONDITIONS = ['crossing', 'crossing_up', 'crossing_down', 'greater_than', 'less_than'] as const;
export const ALERT_SOURCES = ['mark', 'bid', 'ask', 'last'] as const;

export const priceAlertSchema = z.object({
  id: z.string().guid(),
  userId: z.string(),
  marketId: z.string().min(1).max(64),
  market: alertMarketSchema.optional(),
  kind: z.enum(ALERT_KINDS),
  direction: z.enum(['above', 'below']),
  targetPrice: z.string().min(1).max(64),
  status: z.enum(['active', 'fired', 'cancelled', 'expired', 'stopped']),
  firedAt: date.nullable(),
  createdAt: date,
  condition: z.enum(ALERT_CONDITIONS).optional(),
  name: z.string().max(200).nullable().optional(),
  message: z.string().max(2000).nullable().optional(),
  expiresAt: date.nullable().optional(),
  extras: z.array(z.object({ condition: z.enum(['greater_than', 'less_than']), targetPrice: z.string().min(1).max(64) })).optional(),
  frequency: z.enum(['once', 'every_crossing']).optional(),
  fireCount: z.number().int().min(0).optional(),
  lastFiredAt: date.nullable().optional(),
  updatedAt: date.optional(),
  stopReason: z.enum(['burst']).nullable().optional(),
  source: z.enum(ALERT_SOURCES).optional(),
  channels: z
    .array(z.enum(['email', 'push']))
    .nullable()
    .optional(),
  webhookUrl: z.string().max(2048).nullable().optional(),
  checkedAt: date.nullable().optional(),
  unwatched: z.object({ from: date, to: date }).nullable().optional(),
  wait: waitSchema.nullable().optional(),
});

export const alertEvaluationSchema = z.object({
  markSource: z.enum(['dark', 'live']),
  canFire: z.boolean(),
  code: z.enum(['alert.price_unavailable', 'alerts.whale_mark_dark', 'channel.not_configured', 'channel.disabled']).nullable(),
});

export const alertListSchema = z.object({ items: z.array(priceAlertSchema).max(100), evaluation: alertEvaluationSchema });

export const createAlertReplySchema = z.object({ alert: priceAlertSchema, evaluation: alertEvaluationSchema });
export const cancelAlertReplySchema = z.object({ cancelled: z.boolean(), alert: priceAlertSchema.nullable() });
export const updateAlertReplySchema = z.object({ alert: priceAlertSchema });
export const setAlertActiveReplySchema = z.object({ changed: z.boolean(), alert: priceAlertSchema });
export const deleteAlertReplySchema = z.object({ deleted: z.boolean() });
export const evaluateAlertReplySchema = z.object({
  alert: priceAlertSchema.nullable(),
  evaluation: alertEvaluationSchema,
  outcome: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('hold'), markPrice: z.string().min(1) }),
    z.object({ kind: z.literal('fire'), markPrice: z.string().min(1) }),
    z.object({
      kind: z.literal('refuse'),
      code: z.enum([
        'alert.price_unavailable',
        'alert.not_active',
        'alert.invalid_price',
        'alert.portfolio_view_unpublished',
        'alert.kind_unpublished',
        'alerts.whale_mark_dark',
        'channel.not_configured',
        'channel.disabled',
      ]),
      detail: z.string(),
    }),
  ]),
});

export const WEBHOOK_CAUSES = [
  'ok',
  'redirect',
  'refused',
  'unavailable',
  'gateway_timeout',
  'timeout',
  'unreachable',
  'private_address',
] as const;
export const webhookAttemptSchema = z.object({
  n: z.number().int().min(1),
  at: date,
  status: z.number().int().nullable(),
  cause: z.enum(WEBHOOK_CAUSES),
  durationMs: z.number().int().min(0),
});

export const alertTriggerSchema = z.object({
  seq: z.number().int().min(1).optional(),
  alertId: z.string().guid(),
  marketId: z.string().min(1).max(64),
  condition: z.enum(ALERT_CONDITIONS),
  targetPrice: z.string().min(1).max(64),
  markPrice: z.string().min(1).max(64),
  source: z.enum(ALERT_SOURCES).nullable().optional(),
  firedAt: date,
  notificationId: z.string().nullable(),
  deliveries: z.array(notifyDeliverySchema).max(8).optional(),
  webhook: z
    .object({
      status: z.enum(['pending', 'delivered', 'failed']),
      attempts: z.array(webhookAttemptSchema).max(50),
      nextAttemptAt: date.nullable(),
    })
    .nullable()
    .optional(),
});

export const webhookPolicySchema = z.object({
  ports: z.array(z.number().int().min(1).max(65535)).max(32).nullable(),
  retrySeconds: z.array(z.number().int().min(1)).max(32).nullable(),
  timeoutMs: z.number().int().min(1),
});
export const alertTriggersSchema = z.object({ retentionDays: z.number().int().min(1), items: z.array(alertTriggerSchema).max(200) });

export const alertQuotaSchema = z.object({
  kind: z.literal('price'),
  used: z.number().int().min(0),
  max: z.number().int().min(1).nullable(),
  burst: z
    .object({ windowMinutes: z.number().int().min(1), maxTriggers: z.number().int().min(1) })
    .nullable()
    .optional(),
  maxConditions: z.number().int().min(1).nullable().optional(),
  limits: z
    .object({
      expiryDays: z.number().int().min(1).nullable(),
      textLength: z.number().int().min(1).nullable(),
      frequencies: z.array(z.enum(['once', 'every_crossing'])),
    })
    .optional(),
});

export const createAlertsReplySchema = z.object({ alerts: z.array(priceAlertSchema).min(1), evaluation: alertEvaluationSchema });

export const watchRuleSchema = z.object({
  id: z.string().guid(),
  listId: z.string().min(1).max(40),
  listName: z.string().min(1).max(40),
  condition: z.enum(ALERT_CONDITIONS),
  targetPrice: z.string().min(1).max(64),
  status: z.enum(['active', 'stopped']),
  markets: z.array(z.string()),
  createdAt: date,
  lastSyncAt: date.nullable(),
  lastSyncCode: z.string().nullable(),
});
export const watchRulesSchema = z.object({ items: z.array(watchRuleSchema).max(100) });
export const createWatchRuleReplySchema = z.object({ rule: watchRuleSchema, alerts: z.array(priceAlertSchema).min(1) });
export const stopWatchRuleReplySchema = z.object({ rule: watchRuleSchema.nullable() });
