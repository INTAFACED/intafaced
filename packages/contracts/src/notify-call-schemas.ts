import { z } from 'zod';
import { noticeCategorySchema } from './status-page.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { waitSchema } from './alert-wait.js';
import { watchSchema } from './alert-watch.js';
import { alertMarketSchema } from './notify-room.js';

export const CHANNEL_IDS = ['inapp', 'email', 'push', 'sms'] as const;

export type ChannelId = (typeof CHANNEL_IDS)[number];

export const OUT_OF_APP_CHANNELS = ['email', 'push', 'sms'] as const satisfies readonly ChannelId[];

export const outOfAppChannelSchema = z.enum(OUT_OF_APP_CHANNELS);

export const channelSettingOutput = z.object({
  channel: outOfAppChannelSchema,
  configured: z.boolean(),
  requires: z.array(z.string()),
  enabled: z.boolean().nullable(),
  adapter: z.string().nullable(),
  version: z.number().int().nonnegative(),
  effective: z.enum(['sending', 'disabled', 'unconfigured']),
  notConnected: z.string().nullable(),
});

export const TEMPLATE_KEYS = [
  'recovery_code',
  'verification_code',
  'login_code',
  'registration_code',
  'security_notice',
  'kyc_decision',
] as const;

export const templateKeySchema = z.enum(TEMPLATE_KEYS);

export const templateOutput = z.object({
  key: templateKeySchema,
  fields: z.array(z.string()),
  current: z
    .object({ version: z.number().int().positive(), subject: z.string(), body: z.string(), authorId: z.string(), createdAt: z.string() })
    .nullable(),
});

export const NOTICE_KINDS = ['announcement', 'maintenance', 'incident', 'changelog', 'fee_change'] as const;

export const INCIDENT_PHASES = ['investigating', 'identified', 'update', 'monitoring', 'resolved'] as const;

export const CHANGELOG_AREAS = [
  'trading',
  'market_data',
  'account',
  'wallet',
  'payments',
  'webhooks',
  'websocket',
  'fix',
  'authentication',
] as const;

export const changelogArea = z.enum(CHANGELOG_AREAS);

export const changelogDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const changelogOutput = z.object({
  area: changelogArea,
  breaking: z.boolean(),
  endpoints: z.array(z.string()),
  scopes: z.array(z.string()),
  addedOn: changelogDay.nullable(),
  releaseOn: changelogDay.nullable(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  migrationNote: z.string().nullable(),
  retired: z.array(z.string()),
});

export const NOTICE_AUDIENCES = ['everyone', 'p2p-merchants'] as const;

export const noticeWireOutput = z.object({
  id: z.string().guid(),
  kind: z.enum(NOTICE_KINDS),
  title: z.string(),
  body: z.string(),
  status: z.enum(['draft', 'published']),
  publishedAt: z.string().nullable(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  version: z.number().int(),
  asset: z.string().nullable(),
  network: z.string().nullable(),
  phase: z.enum(INCIDENT_PHASES).nullable(),
  changelog: changelogOutput.nullable(),
  category: noticeCategorySchema.nullable(),
  audience: z.enum(NOTICE_AUDIENCES),
});

export const statusImpact = z.enum(['none', 'minor', 'major', 'critical']);

export const STATUS_COMPONENT_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;

export const NOTICE_ASSET_PATTERN = /^[A-Z0-9]{2,20}$/;

export const noticeAsset = z.string().regex(NOTICE_ASSET_PATTERN);

export const NOTICE_NETWORK_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;

export const noticeNetwork = z.string().regex(NOTICE_NETWORK_PATTERN);

export const changelogInput = z.object({
  area: z.string().max(32).nullable().optional(),
  breaking: z.boolean().nullable().optional(),
  endpoints: z.array(z.string().max(200)).max(50).nullable().optional(),
  scopes: z.array(z.string().max(200)).max(50).nullable().optional(),
  addedOn: changelogDay.nullable().optional(),
  releaseOn: changelogDay.nullable().optional(),
  before: z.string().max(4000).nullable().optional(),
  after: z.string().max(4000).nullable().optional(),
  migrationNote: z.string().max(4000).nullable().optional(),
  retired: z.array(z.string().max(200)).max(50).nullable().optional(),
});

export const MAINTENANCE_REMINDER_MINUTES_MAX = 43_200;

export const MAINTENANCE_REMINDERS_MAX = 10;

export const proposalOutput = z.object({ targetId: z.string(), expectedVersion: z.string(), payloadHash: z.string() });

export type RecipientState = 'active' | 'unconfirmed' | 'quarantined';

export const RECIPIENT_STATES: readonly RecipientState[] = ['active', 'unconfirmed', 'quarantined'];

export const operatorDeliveriesInput = z
  .object({
    limit: z.number().int().min(1).max(200).optional(),
    status: z.enum(['pending', 'accepted', 'refused', 'failed', 'abandoned']).optional(),
  })
  .optional();

export const channelSchema = z.enum(CHANNEL_IDS);

export const deliveryOutput = z.object({
  channel: channelSchema,
  status: z.enum(['pending', 'accepted', 'refused', 'failed', 'abandoned']),
  attempts: z.number().int().nonnegative(),
  attemptedAt: z.string().nullable(),
  acceptedAt: z.string().nullable(),
  refusalCode: z.string().nullable(),
});

export const operatorDeliveryOutput = deliveryOutput.extend({
  id: z.string().guid(),
  notificationId: z.string().guid(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type SourcedAlertKind = 'price' | 'funding' | 'liquidation_proximity' | 'whale' | 'watch';

export const SOURCED_ALERT_KINDS = [
  'price',
  'funding',
  'liquidation_proximity',
  'whale',
  'watch',
] as const satisfies readonly SourcedAlertKind[];

export type AlertCondition = 'crossing' | 'crossing_up' | 'crossing_down' | 'greater_than' | 'less_than';

export const ALERT_CONDITIONS = [
  'crossing',
  'crossing_up',
  'crossing_down',
  'greater_than',
  'less_than',
] as const satisfies readonly AlertCondition[];

export const EXTRA_CONDITIONS = ['greater_than', 'less_than'] as const;

export type AlertFrequency = 'once' | 'every_crossing';

export const ALERT_FREQUENCIES = ['once', 'every_crossing'] as const satisfies readonly AlertFrequency[];

export type AlertPriceSource = 'mark' | 'bid' | 'ask' | 'last';

export const ALERT_PRICE_SOURCES = ['mark', 'bid', 'ask', 'last'] as const satisfies readonly AlertPriceSource[];

export const ALERT_OUT_CHANNELS = ['email', 'push'] as const;

export const alertUnwatchedSpan = z.object({ from: z.string(), to: z.string() });

export const priceAlertOutput = z.object({
  id: z.string().guid(),
  userId: z.string(),
  marketId: z.string(),
  market: alertMarketSchema.optional(),
  kind: z.enum(SOURCED_ALERT_KINDS),
  direction: z.enum(['above', 'below']),
  targetPrice: z.string(),
  status: z.enum(['active', 'fired', 'cancelled', 'expired', 'stopped']),
  firedAt: z.string().nullable(),
  createdAt: z.string(),
  condition: z.enum(ALERT_CONDITIONS),
  name: z.string().nullable(),
  message: z.string().nullable(),
  expiresAt: z.string().nullable(),
  updatedAt: z.string(),
  extras: z.array(z.object({ condition: z.enum(EXTRA_CONDITIONS), targetPrice: z.string() })),
  frequency: z.enum(ALERT_FREQUENCIES),
  source: z.enum(ALERT_PRICE_SOURCES),
  fireCount: z.number().int(),
  stopReason: z.enum(['burst']).nullable(),
  lastFiredAt: z.string().nullable(),
  channels: z.array(z.enum(ALERT_OUT_CHANNELS)).nullable(),
  webhookUrl: z.string().nullable(),
  checkedAt: z.string().nullable().optional(),
  unwatched: alertUnwatchedSpan.nullable().optional(),
  wait: waitSchema.nullable().optional(),
  watch: watchSchema.nullable().optional(),
  /** The condition of `watch` in the words the phone shows. */
  says: z.string().optional(),
});

export const alertLimitsOutput = z.object({
  expiryDays: z.number().int().min(1).nullable(),
  textLength: z.number().int().min(1).nullable(),
  frequencies: z.array(z.enum(ALERT_FREQUENCIES)),
});

export const alertEvaluationOutput = z.object({
  markSource: z.enum(['dark', 'live']),
  canFire: z.boolean(),
  code: z.enum(['alert.price_unavailable', 'alerts.whale_mark_dark', 'channel.not_configured', 'channel.disabled']).nullable(),
});

export const alertExtras = {
  condition: z.enum(ALERT_CONDITIONS).optional(),
  name: z.string().max(2000).optional(),
  message: z.string().max(2000).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  frequency: z.enum(ALERT_FREQUENCIES).optional(),
  source: z.enum(ALERT_PRICE_SOURCES).optional(),
  extras: z
    .array(z.object({ condition: z.enum(EXTRA_CONDITIONS), targetPrice: z.string().min(1).max(64) }))
    .max(20)
    .optional(),
  channels: z.array(z.enum(ALERT_OUT_CHANNELS)).max(ALERT_OUT_CHANNELS.length).optional(),
  webhookUrl: z.string().max(2048).optional(),
};

export type UnpublishedAlertKind = 'intelligence';

export const UNPUBLISHED_ALERT_KINDS = ['intelligence'] as const satisfies readonly UnpublishedAlertKind[];

export const categoryPrefRowOutput = z.object({
  category: z.enum(['security', 'orders', 'price_alerts', 'promotions', 'news', 'status']),
  channel: z.enum(['email', 'push', 'sms', 'in_app']),
  enabled: z.boolean(),
  locked: z.boolean(),
  configured: z.boolean(),
  notConnected: z.enum(['vendor.email', 'vendor.push', 'vendor.sms']).nullable(),
});

export const categoryPrefResultOutput = z.object({
  rows: z.array(categoryPrefRowOutput),
  locked: z.boolean(),
});

export const webhookAttemptOutput = z.object({
  n: z.number().int(),
  at: z.string(),
  status: z.number().int().nullable(),
  cause: z.enum(['ok', 'redirect', 'refused', 'unavailable', 'gateway_timeout', 'timeout', 'unreachable', 'private_address']),
  durationMs: z.number().int(),
});

export const watchRuleOutput = z.object({
  id: z.string(),
  listId: z.string(),
  listName: z.string(),
  condition: z.enum(ALERT_CONDITIONS),
  targetPrice: z.string(),
  status: z.enum(['active', 'stopped']),
  markets: z.array(z.string()),
  createdAt: z.string(),
  lastSyncAt: z.string().nullable(),
  lastSyncCode: z.string().nullable(),
});

export const statusComponentId = z.enum(['api', 'webhooks', 'console']);

export const statusFeedOutput = z.object({
  asOf: z.string(),
  components: z.array(
    z.object({
      component: statusComponentId,
      state: z.enum(['unknown', 'maintenance', 'degraded', 'partial_outage', 'major_outage']),
      basis: z.enum(['incident', 'maintenance', 'no_measurement']),
      since: z.string().nullable(),
    }),
  ),
  incidents: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      impact: statusImpact.nullable(),
      components: z.array(statusComponentId),
      openedAt: z.string(),
      resolvedAt: z.string().nullable(),
      updates: z.array(
        z.object({
          id: z.string(),
          body: z.string(),
          impact: statusImpact.nullable(),
          publishedAt: z.string(),
          resolves: z.boolean(),
        }),
      ),
    }),
  ),
  maintenance: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      components: z.array(statusComponentId),
      startsAt: z.string().nullable(),
      endsAt: z.string().nullable(),
    }),
  ),
  history: z.object({
    basis: z.literal('incident_notices_only'),
    days: z.array(
      z.object({
        date: z.string(),
        components: z.array(
          z.object({ component: statusComponentId, incidentMinutes: z.number().int().min(0), worstImpact: statusImpact.nullable() }),
        ),
      }),
    ),
  }),
});

export const noticeLanguage = z.string().min(2).max(8);

export const localizedNoticeOutput = noticeWireOutput.extend({ language: z.string() });

export const VENUE_INCIDENT_CODES = ['notify.incident_silence', 'notify.incident_all_clear_refused'] as const;

export const venueIncidentOutput = z.object({
  allFine: z.literal(false),
  code: z.enum(VENUE_INCIDENT_CODES).nullable(),
  incidentSilence: z.boolean(),
  allClear: z.boolean(),
});

export const severitySchema = z.enum(['info', 'action', 'critical']);

export const notificationOutput = z.object({
  id: z.string().guid(),
  userId: z.string(),
  kind: z.string(),
  titleKey: z.string(),
  bodyKey: z.string(),
  title: z.string(),
  body: z.string(),
  params: z.record(z.string(), jsonValueSchema),
  href: z.string().nullable(),
  severity: severitySchema,
  readAt: z.string().nullable(),
  sourceSubject: z.string(),
  sourceIdempotencyKey: z.string(),
  createdAt: z.string(),
});
