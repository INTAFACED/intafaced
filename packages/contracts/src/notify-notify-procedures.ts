import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { NOTICE_CATEGORY_ID, STATUS_COMPONENTS_MAX } from './status-page.js';
import { WAIT_ANSWERED, WAIT_ANSWERS, WAIT_MOVED, waitDraftSchema } from './alert-wait.js';
import { watchSchema } from './alert-watch.js';
import { alertMarketSchema } from './notify-room.js';
import {
  ALERT_CONDITIONS,
  alertEvaluationOutput,
  alertExtras,
  alertLimitsOutput,
  categoryPrefResultOutput,
  categoryPrefRowOutput,
  changelogArea,
  changelogDay,
  changelogInput,
  channelSettingOutput,
  deliveryOutput,
  INCIDENT_PHASES,
  localizedNoticeOutput,
  MAINTENANCE_REMINDER_MINUTES_MAX,
  MAINTENANCE_REMINDERS_MAX,
  NOTICE_AUDIENCES,
  NOTICE_KINDS,
  noticeAsset,
  noticeLanguage,
  noticeNetwork,
  noticeWireOutput,
  operatorDeliveriesInput,
  operatorDeliveryOutput,
  outOfAppChannelSchema,
  priceAlertOutput,
  proposalOutput,
  RECIPIENT_STATES,
  SOURCED_ALERT_KINDS,
  STATUS_COMPONENT_PATTERN,
  statusFeedOutput,
  statusImpact,
  templateOutput,
  UNPUBLISHED_ALERT_KINDS,
  watchRuleOutput,
  webhookAttemptOutput,
  notificationOutput,
} from './notify-call-schemas.js';

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc' } as const;

export const NOTIFY_CHANNEL_SETTINGS = defineProcedure({
  ...base,
  name: 'notify.notify.channelSettings',
  kind: 'query',
  path: 'notify.channelSettings',
  access: { caller: 'scope', scope: 'admin:read', module: 'notify' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(channelSettingOutput),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_TEMPLATES = defineProcedure({
  ...base,
  name: 'notify.notify.templates',
  kind: 'query',
  path: 'notify.templates',
  access: { caller: 'scope', scope: 'admin:read', module: 'notify' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(templateOutput),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_OPERATOR_NOTICES = defineProcedure({
  ...base,
  name: 'notify.notify.operatorNotices',
  kind: 'query',
  path: 'notify.operatorNotices',
  access: { caller: 'scope', scope: 'admin:write', module: 'notify' },
  refusals: {},
  input: z.object({ kind: z.enum(NOTICE_KINDS).optional(), limit: z.number().int().min(1) }),
  output: z.array(
    noticeWireOutput.extend({
      impact: statusImpact.nullable(),
      components: z.array(z.string()),
      parentId: z.string().guid().nullable(),
      resolves: z.boolean(),
      authorId: z.string(),
      createdAt: z.string(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_DRAFT_NOTICE = defineProcedure({
  ...base,
  name: 'notify.notify.draftNotice',
  kind: 'mutation',
  path: 'notify.draftNotice',
  access: { caller: 'scope', scope: 'admin:write', module: 'notify' },
  refusals: {},
  input: z.object({
    kind: z.enum(NOTICE_KINDS),
    title: z.string().min(1).max(200),
    body: z.string().min(1).max(8000),
    startsAt: z.string().datetime({ offset: true }).nullable().optional(),
    endsAt: z.string().datetime({ offset: true }).nullable().optional(),
    impact: statusImpact.nullable().optional(),
    components: z.array(z.string().regex(STATUS_COMPONENT_PATTERN)).max(STATUS_COMPONENTS_MAX).nullable().optional(),
    parentId: z.string().guid().nullable().optional(),
    resolves: z.boolean().nullable().optional(),
    asset: noticeAsset.nullable().optional(),
    network: noticeNetwork.nullable().optional(),
    phase: z.enum(INCIDENT_PHASES).nullable().optional(),
    changelog: changelogInput.nullable().optional(),
    reminderOffsets: z
      .array(z.number().int().min(1).max(MAINTENANCE_REMINDER_MINUTES_MAX))
      .max(MAINTENANCE_REMINDERS_MAX)
      .nullable()
      .optional(),
    category: z.string().regex(NOTICE_CATEGORY_ID).nullable().optional(),
    audience: z.enum(NOTICE_AUDIENCES).nullable().optional(),
    translations: z
      .record(z.string().min(2).max(8), z.object({ title: z.string().min(1).max(200), body: z.string().min(1).max(8000) }))
      .nullable()
      .optional(),
    clientRequestId: z.string().min(1).max(128),
  }),
  output: noticeWireOutput,
  samples: [
    { verdict: 'accept', input: { kind: 'announcement', title: 'USDC', body: 'USDC', clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_NOTICE_PROPOSAL = defineProcedure({
  ...base,
  name: 'notify.notify.noticeProposal',
  kind: 'query',
  path: 'notify.noticeProposal',
  access: { caller: 'scope', scope: 'admin:write', module: 'notify' },
  refusals: {},
  input: z.object({ id: z.string().guid() }),
  output: proposalOutput.extend({ actionType: z.literal('notify.notice.publish'), targetService: z.literal('svc-notify') }),
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_PUBLISH_NOTICE = defineProcedure({
  ...base,
  name: 'notify.notify.publishNotice',
  kind: 'mutation',
  path: 'notify.publishNotice',
  access: { caller: 'scope', scope: 'admin:write', module: 'notify' },
  refusals: {},
  input: z.object({
    id: z.string().guid(),
    clientRequestId: z.string().min(1).max(128),
    approvalId: z.string().min(1).max(128),
    operationId: z.string().min(1).max(128),
  }),
  output: noticeWireOutput,
  samples: [
    {
      verdict: 'accept',
      input: { id: '11111111-1111-4111-8111-111111111111', clientRequestId: 'USDC', approvalId: 'USDC', operationId: 'USDC' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_NOTICE_AUDIENCES = defineProcedure({
  ...base,
  name: 'notify.notify.noticeAudiences',
  kind: 'query',
  path: 'notify.noticeAudiences',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(z.object({ id: z.enum(NOTICE_AUDIENCES), available: z.boolean() })),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_OPERATOR_RECIPIENTS = defineProcedure({
  ...base,
  name: 'notify.notify.operatorRecipients',
  kind: 'query',
  path: 'notify.operatorRecipients',
  access: { caller: 'scope', scope: 'admin:read', module: 'notify' },
  refusals: {},
  input: z.object({
    state: z.enum(RECIPIENT_STATES as unknown as [string, ...string[]]),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({
    threshold: z.number().int().nullable(),
    thresholdCode: z.literal('notify.quarantine_threshold_unset').nullable(),
    items: z.array(
      z.object({
        userId: z.string(),
        channel: outOfAppChannelSchema,
        address: z.string(),
        state: z.enum(['active', 'unconfirmed', 'quarantined']),
        consecutiveFailures: z.number().int(),
        lastFailureAt: z.string().nullable(),
        lastFailureCode: z.string().nullable(),
        quarantinedAt: z.string().nullable(),
        quarantineReason: z.string().nullable(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { state: 'active' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_OPERATOR_RELEASE_RECIPIENT = defineProcedure({
  ...base,
  name: 'notify.notify.operatorReleaseRecipient',
  kind: 'mutation',
  path: 'notify.operatorReleaseRecipient',
  access: { caller: 'scope', scope: 'admin:write', module: 'notify' },
  refusals: {},
  input: z.object({
    userId: z.string().min(1).max(128),
    channel: outOfAppChannelSchema,
    reason: z.string().max(500),
    reasonId: z.string().min(1).max(128),
  }),
  output: z.object({ released: z.literal(true), replayed: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { userId: 'USDC', channel: 'email', reason: 'USDC', reasonId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_OPERATOR_DELIVERIES = defineProcedure({
  ...base,
  name: 'notify.notify.operatorDeliveries',
  kind: 'query',
  path: 'notify.operatorDeliveries',
  access: { caller: 'scope', scope: 'admin:read', module: 'notify' },
  refusals: {},
  input: operatorDeliveriesInput,
  output: z.array(operatorDeliveryOutput),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_NOTICES = defineProcedure({
  ...base,
  name: 'notify.notify.notices',
  kind: 'query',
  path: 'notify.notices',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    kind: z.enum(NOTICE_KINDS).optional(),
    limit: z.number().int().min(1),
    after: z.string().guid().optional(),
  }),
  output: z.array(noticeWireOutput),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_MUTE_PREFS = defineProcedure({
  ...base,
  name: 'notify.notify.mutePrefs',
  kind: 'query',
  path: 'notify.mutePrefs',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(
    z.object({
      channel: z.enum(['email', 'push', 'sms']),
      muted: z.boolean(),
    }),
  ),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_SET_MUTE = defineProcedure({
  ...base,
  name: 'notify.notify.setMute',
  kind: 'mutation',
  path: 'notify.setMute',
  access: { caller: 'scope', scope: 'notify:write', keys: 'only_tighter', module: 'notify' },
  refusals: {},
  input: z.object({ channel: z.enum(['email', 'push', 'sms']), muted: z.boolean() }),
  output: z.array(
    z.object({
      channel: z.enum(['email', 'push', 'sms']),
      muted: z.boolean(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { channel: 'email', muted: true } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_NOTICE = defineProcedure({
  ...base,
  name: 'notify.notify.notice',
  kind: 'query',
  path: 'notify.notice',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ id: z.string().guid() }),
  output: noticeWireOutput,
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_NOTICE_STATUS = defineProcedure({
  ...base,
  name: 'notify.notify.noticeStatus',
  kind: 'query',
  path: 'notify.noticeStatus',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    incidents: z.array(noticeWireOutput),
    maintenance: z.array(noticeWireOutput),
  }),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_ALERTS = defineProcedure({
  ...base,
  name: 'notify.notify.alerts',
  kind: 'query',
  path: 'notify.alerts',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().min(1).max(100).optional(),
    })
    .optional(),
  output: z.object({ items: z.array(priceAlertOutput), evaluation: alertEvaluationOutput }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_CREATE_ALERT = defineProcedure({
  ...base,
  name: 'notify.notify.createAlert',
  kind: 'mutation',
  path: 'notify.createAlert',
  access: { caller: 'scope', scope: 'notify:write', module: 'notify' },
  refusals: {},
  input: z.union([
    z.object({
      kind: z.literal('price').optional(),
      market: alertMarketSchema,
      direction: z.enum(['above', 'below']),
      targetPrice: z.string().max(64).optional(),
      ...alertExtras,
    }),
    z.object({
      kind: z.literal('price').optional(),
      marketId: z.string().min(1).max(64),
      direction: z.enum(['above', 'below']),
      targetPrice: z.string().max(64).optional(),
      ...alertExtras,
    }),
    z.object({
      kind: z.enum(SOURCED_ALERT_KINDS).optional(),
      marketId: z.string().min(1).max(64),
      direction: z.enum(['above', 'below']),
      targetPrice: z.string().min(1).max(64),
      ...alertExtras,
    }),
    z.object({
      kind: z.enum(UNPUBLISHED_ALERT_KINDS),
      marketId: z.string().min(1).max(64).optional(),
      direction: z.enum(['above', 'below']).optional(),
      targetPrice: z.string().min(1).max(64).optional(),
    }),
    z.object({
      kind: z.literal('portfolio'),
    }),
  ]),
  output: z.object({ alert: priceAlertOutput, evaluation: alertEvaluationOutput }),
  samples: [
    { verdict: 'accept', input: { marketId: 'USDC', direction: 'above' } },
    { verdict: 'accept', input: { market: { kind: 'venue', symbol: 'BTC-PERP' }, direction: 'above', targetPrice: '100000' } },
    { verdict: 'accept', input: { market: { kind: 'venue', symbol: 'xyz:GOLD-PERP' }, direction: 'above', targetPrice: '5000' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_CREATE_WAIT = defineProcedure({
  ...base,
  name: 'notify.notify.createWait',
  kind: 'mutation',
  path: 'notify.createWait',
  access: { caller: 'scope', scope: 'notify:write', module: 'notify' },
  refusals: {},
  input: z
    .object({
      symbol: z.string().min(1).max(64),
      /** The price it waits for. Left out when it waits for `watch`. */
      direction: z.enum(['above', 'below']).optional(),
      targetPrice: z.string().min(1).max(64).optional(),
      /** A condition instead of a price. It names its own candle, so `wait.frame` is null. */
      watch: watchSchema.optional(),
      /** When it stops waiting. Left out, it waits as long as a waiting order may. */
      expiresAt: z.string().datetime({ offset: true }).optional(),
      wait: waitDraftSchema,
    })
    .refine(
      ({ direction, targetPrice, watch, wait }) =>
        watch
          ? direction === undefined && targetPrice === undefined && wait.frame === null
          : direction !== undefined && targetPrice !== undefined,
      'it waits for a price or for a condition',
    ),
  checks: {
    position_has_size: { at: 'input.wait', says: 'a plan for a position names how much the person held' },
    waits_for_one_thing: { at: 'input', says: 'it waits for a price or for a condition' },
  },
  output: z.object({ alert: priceAlertOutput }),
  samples: [
    {
      verdict: 'accept',
      input: {
        symbol: 'ETH-PERP',
        watch: {
          what: { is: 'study', id: 'rsi', set: [14], line: 0 },
          way: 'below',
          than: { is: 'level', value: '30' },
          frame: '1h',
          on: 'close',
        },
        wait: {
          sentence: 'if eth rsi closes below 30 on 1h, buy $500 stop 2%',
          frame: null,
          plan: { do: 'order', symbol: 'ETH-PERP', side: 'buy', value: '500', stop: '2900' },
          owner: null,
          held: null,
        },
      },
    },
    {
      verdict: 'refuse',
      by: 'waits_for_one_thing',
      input: {
        symbol: 'BTC-PERP',
        wait: {
          sentence: 'buy 500',
          frame: null,
          plan: { do: 'order', symbol: 'BTC-PERP', side: 'buy', value: '500' },
          owner: null,
          held: null,
        },
      },
    },
    {
      verdict: 'refuse',
      by: 'position_has_size',
      input: {
        symbol: 'BTC-PERP',
        direction: 'below',
        targetPrice: '44000',
        wait: {
          sentence: 'if btc closes the hour below 44k, close half',
          frame: '1h',
          plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
          owner: '0x1111111111111111111111111111111111111111',
          held: null,
        },
      },
    },
    {
      verdict: 'accept',
      input: {
        symbol: 'BTC-PERP',
        direction: 'below',
        targetPrice: '44000',
        wait: {
          sentence: 'if btc closes the hour below 44k, close half',
          frame: '1h',
          plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
          owner: '0x1111111111111111111111111111111111111111',
          held: '0.25',
        },
      },
    },
    {
      verdict: 'refuse',
      input: {
        symbol: 'BTC-PERP',
        direction: 'below',
        targetPrice: '44000',
        wait: {
          sentence: 'if btc hits 44k, buy eth',
          frame: null,
          plan: { do: 'order', symbol: 'ETH-PERP', side: 'buy' },
          owner: null,
          held: null,
        },
      },
    },
  ],
});

/** An alert on a study of the chart, a drawn line, funding, open interest or the move of a day. */
export const NOTIFY_CREATE_WATCH = defineProcedure({
  ...base,
  name: 'notify.notify.createWatch',
  kind: 'mutation',
  path: 'notify.createWatch',
  access: { caller: 'scope', scope: 'notify:write', module: 'notify' },
  refusals: {},
  input: z.object({
    symbol: z.string().min(1).max(64),
    watch: watchSchema,
    frequency: alertExtras.frequency,
    message: alertExtras.message,
    expiresAt: alertExtras.expiresAt,
  }),
  output: z.object({ alert: priceAlertOutput }),
  samples: [
    {
      verdict: 'accept',
      input: {
        symbol: 'ETH-PERP',
        watch: {
          what: { is: 'study', id: 'rsi', set: [14], line: 0 },
          way: 'below',
          than: { is: 'level', value: '30' },
          frame: '1h',
          on: 'close',
        },
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_ANSWER_WAIT = defineProcedure({
  ...base,
  name: 'notify.notify.answerWait',
  kind: 'mutation',
  path: 'notify.answerWait',
  access: { caller: 'scope', scope: 'notify:write', module: 'notify', keys: 'never' },
  refusals: { [WAIT_ANSWERED]: 'CONFLICT', [WAIT_MOVED]: 'CONFLICT' },
  /** `not_sent` gives an order back that this same `by` took: nothing went out, so it asks again. */
  input: z
    .object({ id: z.string().guid(), answer: z.enum([...WAIT_ANSWERS, 'not_sent']), by: z.string().min(1).max(200).optional() })
    .refine(({ answer, by }) => answer !== 'not_sent' || by !== undefined, 'not_sent names the try that took the order'),
  checks: { not_sent_names_its_try: { at: 'input', says: 'not_sent names the try that took the order' } },
  output: z.object({ alert: priceAlertOutput }),
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111', answer: 'passed' } },
    {
      verdict: 'accept',
      input: { id: '11111111-1111-4111-8111-111111111111', answer: 'not_sent', by: '22222222-2222-4222-8222-222222222222' },
    },
    { verdict: 'refuse', input: { id: '11111111-1111-4111-8111-111111111111', answer: 'sent' } },
    { verdict: 'refuse', by: 'not_sent_names_its_try', input: { id: '11111111-1111-4111-8111-111111111111', answer: 'not_sent' } },
  ],
});

export const NOTIFY_CANCEL_ALERT = defineProcedure({
  ...base,
  name: 'notify.notify.cancelAlert',
  kind: 'mutation',
  path: 'notify.cancelAlert',
  access: { caller: 'scope', scope: 'notify:write', keys: 'never', module: 'notify' },
  refusals: {},
  input: z.object({ id: z.string().guid() }),
  output: z.object({ cancelled: z.boolean(), alert: priceAlertOutput.nullable() }),
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_CATEGORY_PREFS = defineProcedure({
  ...base,
  name: 'notify.notify.categoryPrefs',
  kind: 'query',
  path: 'notify.categoryPrefs',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(categoryPrefRowOutput),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_SET_CATEGORY_PREF = defineProcedure({
  ...base,
  name: 'notify.notify.setCategoryPref',
  kind: 'mutation',
  path: 'notify.setCategoryPref',
  access: { caller: 'scope', scope: 'notify:write', keys: 'only_tighter', module: 'notify' },
  refusals: {},
  input: z.object({
    category: z.string().min(1).max(32),
    channel: z.string().min(1).max(16),
    enabled: z.boolean(),
    clientRequestId: z.string().min(1).max(128),
  }),
  output: categoryPrefResultOutput,
  samples: [
    { verdict: 'accept', input: { category: 'USDC', channel: 'USDC', enabled: true, clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_UPDATE_ALERT = defineProcedure({
  ...base,
  name: 'notify.notify.updateAlert',
  kind: 'mutation',
  path: 'notify.updateAlert',
  access: { caller: 'scope', scope: 'notify:write', keys: 'never', module: 'notify' },
  refusals: {},
  input: z.object({
    id: z.string().guid(),
    targetPrice: z.string().min(1).max(64).optional(),
    condition: z.enum(ALERT_CONDITIONS).optional(),
    name: z.string().max(2000).nullable().optional(),
    message: z.string().max(2000).nullable().optional(),
    expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
    extras: alertExtras.extras,
    frequency: alertExtras.frequency,
    source: alertExtras.source,
    watch: watchSchema.optional(),
  }),
  output: z.object({ alert: priceAlertOutput }),
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_SET_ALERT_ACTIVE = defineProcedure({
  ...base,
  name: 'notify.notify.setAlertActive',
  kind: 'mutation',
  path: 'notify.setAlertActive',
  access: { caller: 'scope', scope: 'notify:write', keys: 'only_tighter', module: 'notify' },
  refusals: {},
  input: z.object({ id: z.string().guid(), active: z.boolean() }),
  output: z.object({ changed: z.boolean(), alert: priceAlertOutput }),
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111', active: true } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_DELETE_ALERT = defineProcedure({
  ...base,
  name: 'notify.notify.deleteAlert',
  kind: 'mutation',
  path: 'notify.deleteAlert',
  access: { caller: 'scope', scope: 'notify:write', keys: 'never', module: 'notify' },
  refusals: {},
  input: z.object({ id: z.string().guid() }),
  output: z.object({ deleted: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_ALERT_WEBHOOK_POLICY = defineProcedure({
  ...base,
  name: 'notify.notify.alertWebhookPolicy',
  kind: 'query',
  path: 'notify.alertWebhookPolicy',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    ports: z.array(z.number().int()).nullable(),
    retrySeconds: z.array(z.number().int()).nullable(),
    timeoutMs: z.number().int(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_ALERT_TRIGGERS = defineProcedure({
  ...base,
  name: 'notify.notify.alertTriggers',
  kind: 'query',
  path: 'notify.alertTriggers',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: z.object({ alertId: z.string().guid().optional(), limit: z.number().int().min(1).max(200) }),
  output: z.object({
    retentionDays: z.number().int(),
    items: z.array(
      z.object({
        alertId: z.string().guid(),
        seq: z.number().int(),
        marketId: z.string(),
        condition: z.enum(['crossing', 'crossing_up', 'crossing_down', 'greater_than', 'less_than']),
        targetPrice: z.string(),
        markPrice: z.string(),
        source: z.enum(['mark', 'bid', 'ask', 'last']).nullable().optional(),
        firedAt: z.string(),
        notificationId: z.string().nullable(),
        deliveries: z.array(deliveryOutput),
        webhook: z
          .object({
            status: z.enum(['pending', 'delivered', 'failed']),
            attempts: z.array(webhookAttemptOutput),
            nextAttemptAt: z.string().nullable(),
          })
          .nullable(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_ALERT_QUOTA = defineProcedure({
  ...base,
  name: 'notify.notify.alertQuota',
  kind: 'query',
  path: 'notify.alertQuota',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    kind: z.literal('price'),
    used: z.number().int().min(0),
    max: z.number().int().min(1).nullable(),
    burst: z.object({ windowMinutes: z.number().int().min(1), maxTriggers: z.number().int().min(1) }).nullable(),
    maxConditions: z.number().int().min(1).nullable(),
    limits: alertLimitsOutput.optional(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_CREATE_ALERTS = defineProcedure({
  ...base,
  name: 'notify.notify.createAlerts',
  kind: 'mutation',
  path: 'notify.createAlerts',
  access: { caller: 'scope', scope: 'notify:write', module: 'notify' },
  refusals: {},
  input: z.object({
    marketIds: z.array(z.string().min(1).max(64)).min(1).max(100),
    direction: z.enum(['above', 'below']),
    targetPrice: z.string().max(64).optional(),
    ...alertExtras,
  }),
  output: z.object({ alerts: z.array(priceAlertOutput).min(1), evaluation: alertEvaluationOutput }),
  samples: [
    { verdict: 'accept', input: { marketIds: ['USDC'], direction: 'above' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_WATCHLIST_ALERTS = defineProcedure({
  ...base,
  name: 'notify.notify.watchlistAlerts',
  kind: 'query',
  path: 'notify.watchlistAlerts',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ items: z.array(watchRuleOutput) }),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_CREATE_WATCHLIST_ALERT = defineProcedure({
  ...base,
  name: 'notify.notify.createWatchlistAlert',
  kind: 'mutation',
  path: 'notify.createWatchlistAlert',
  access: { caller: 'scope', scope: 'notify:write', module: 'notify' },
  refusals: {},
  input: z.object({
    listId: z.string().min(1).max(40),
    condition: z.enum(ALERT_CONDITIONS),
    targetPrice: z.string().max(64).optional(),
  }),
  output: z.object({ rule: watchRuleOutput, alerts: z.array(priceAlertOutput).min(1) }),
  samples: [
    { verdict: 'accept', input: { listId: 'USDC', condition: 'crossing' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_STOP_WATCHLIST_ALERT = defineProcedure({
  ...base,
  name: 'notify.notify.stopWatchlistAlert',
  kind: 'mutation',
  path: 'notify.stopWatchlistAlert',
  access: { caller: 'scope', scope: 'notify:write', keys: 'never', module: 'notify' },
  refusals: {},
  input: z.object({ id: z.string().guid() }),
  output: z.object({ rule: watchRuleOutput.nullable() }),
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_STATUS_FEED = defineProcedure({
  ...base,
  name: 'notify.notify.statusFeed',
  kind: 'query',
  path: 'notify.statusFeed',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ days: z.number().int().min(1) }),
  output: statusFeedOutput,
  samples: [
    { verdict: 'accept', input: { days: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_CHANGELOG = defineProcedure({
  ...base,
  name: 'notify.notify.changelog',
  kind: 'query',
  path: 'notify.changelog',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    area: changelogArea.optional(),
    breaking: z.boolean().optional(),
    limit: z.number().int().min(1),
    language: noticeLanguage.optional(),
  }),
  output: z.array(localizedNoticeOutput),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_UPCOMING_CHANGES = defineProcedure({
  ...base,
  name: 'notify.notify.upcomingChanges',
  kind: 'query',
  path: 'notify.upcomingChanges',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ language: noticeLanguage.optional() }).optional(),
  output: z.object({
    upcoming: z.array(localizedNoticeOutput),
    retired: z.array(z.object({ endpoint: z.string(), entryId: z.string().guid(), title: z.string(), releaseOn: changelogDay.nullable() })),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const NOTIFY_LIST = defineProcedure({
  ...base,
  name: 'notify.notify.list',
  kind: 'query',
  path: 'notify.list',
  access: { caller: 'scope', scope: 'notify:read', module: 'notify' },
  refusals: {},
  input: z
    .object({
      cursor: z.string().guid().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      unreadOnly: z.boolean().optional(),
    })
    .optional(),
  output: z.object({
    items: z.array(notificationOutput),
    nextCursor: z.string().guid().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
