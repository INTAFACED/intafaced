import { NOTIFY_INBOX_POLICY } from '@intafaced/contracts/notify-inbox-policy';
import {
  NOTIFY_CHANNELS,
  NOTIFY_DELIVERIES,
  NOTIFY_MARK_ALL_READ,
  NOTIFY_MARK_READ,
  NOTIFY_PUSH_KEY,
  NOTIFY_REGISTER_TARGET,
  NOTIFY_REMOVE_TARGET,
  NOTIFY_TARGETS,
  NOTIFY_UNREAD_COUNT,
  NOTIFY_VERIFY_TARGET,
} from '@intafaced/contracts/notify-procedures';
import type { ProcedureInput, ProcedureOutput } from '@intafaced/contracts/procedure';
import {
  ALERT_CONDITIONS,
  ALERT_KINDS,
  ALERT_SOURCES,
  CATEGORY_CHANNELS,
  CATEGORY_IDS,
  WEBHOOK_CAUSES,
  alertEvaluationSchema,
  alertTriggerSchema,
  cancelAlertReplySchema,
  categoryRowSchema,
  createAlertReplySchema,
  createAlertsReplySchema,
  createWatchRuleReplySchema,
  notificationSchema,
  notifyPrefsSchema,
  priceAlertSchema,
  setAlertActiveReplySchema,
  stopWatchRuleReplySchema,
  updateAlertReplySchema,
  watchRuleSchema,
  webhookAttemptSchema,
} from '@intafaced/contracts/notify-room';
import { WAIT_ANSWERED, WAIT_MOVED } from '@intafaced/contracts/alert-wait';
import { z } from 'zod';
import { parsesAs, type ApiClient, type ApiResult } from '../../../shared/api';
import {
  NOTIFY_MUTE_PREFS,
  NOTIFY_SET_MUTE,
  NOTIFY_ALERTS,
  NOTIFY_CREATE_ALERT,
  NOTIFY_CANCEL_ALERT,
  NOTIFY_CATEGORY_PREFS,
  NOTIFY_SET_CATEGORY_PREF,
  NOTIFY_UPDATE_ALERT,
  NOTIFY_SET_ALERT_ACTIVE,
  NOTIFY_ANSWER_WAIT,
  NOTIFY_CREATE_WAIT,
  NOTIFY_DELETE_ALERT,
  NOTIFY_ALERT_WEBHOOK_POLICY,
  NOTIFY_ALERT_TRIGGERS,
  NOTIFY_ALERT_QUOTA,
  NOTIFY_CREATE_ALERTS,
  NOTIFY_WATCHLIST_ALERTS,
  NOTIFY_CREATE_WATCHLIST_ALERT,
  NOTIFY_STOP_WATCHLIST_ALERT,
  NOTIFY_LIST,
} from '@intafaced/contracts/notify-notify-procedures';

export { ALERT_CONDITIONS, ALERT_SOURCES, CATEGORY_CHANNELS, CATEGORY_IDS };

export type Notification = z.infer<typeof notificationSchema>;

export type InboxPage = ProcedureOutput<typeof NOTIFY_LIST>;

export interface ListArgs {
  limit: number;
  cursor?: string | null;
  unreadOnly?: boolean;
}

export function listNotifications(api: ApiClient, args: ListArgs, signal?: AbortSignal): Promise<ApiResult<InboxPage>> {
  return api.call(
    NOTIFY_LIST,
    { limit: args.limit, ...(args.cursor ? { cursor: args.cursor } : {}), ...(args.unreadOnly ? { unreadOnly: true } : {}) },
    { signal },
  );
}

export async function unreadCount(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<number>> {
  const result = await api.call(NOTIFY_UNREAD_COUNT, undefined, { signal });
  return result.ok ? { ok: true, data: result.data.count } : result;
}

export type InboxPolicy = { pageSize: number | null; unreadCap: number | null };
export async function inboxPolicy(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<InboxPolicy>> {
  const result = await api.call(NOTIFY_INBOX_POLICY, undefined, { signal });
  return result.ok ? { ok: true, data: { pageSize: result.data.pageSize, unreadCap: result.data.unreadCap } } : result;
}

export function markRead(api: ApiClient, ids: readonly string[]): Promise<ApiResult<{ marked: number }>> {
  return api.call(NOTIFY_MARK_READ, { ids: [...ids] });
}

export function markAllRead(api: ApiClient): Promise<ApiResult<{ marked: number }>> {
  return api.call(NOTIFY_MARK_ALL_READ, undefined);
}

export type OutOfAppChannel = ProcedureInput<typeof NOTIFY_REMOVE_TARGET>['channel'];
export type ChannelRow = ProcedureOutput<typeof NOTIFY_CHANNELS>[number];
export type MutePref = ProcedureOutput<typeof NOTIFY_MUTE_PREFS>[number];
export type TargetRow = ProcedureOutput<typeof NOTIFY_TARGETS>[number];

export type RegisterResult = ProcedureOutput<typeof NOTIFY_REGISTER_TARGET>;
export type VerifyResult = ProcedureOutput<typeof NOTIFY_VERIFY_TARGET>;

export function registerTarget(
  api: ApiClient,
  channel: OutOfAppChannel,
  address: string,
  locale: string,
): Promise<ApiResult<RegisterResult>> {
  return api.call(NOTIFY_REGISTER_TARGET, { channel, address, locale }, { accept: (row) => row.channel === channel });
}
export const verifyTarget = (api: ApiClient, channel: OutOfAppChannel, code: string): Promise<ApiResult<VerifyResult>> =>
  api.call(NOTIFY_VERIFY_TARGET, { channel, code });
export const removeTarget = (api: ApiClient, channel: OutOfAppChannel): Promise<ApiResult<{ removed: boolean }>> =>
  api.call(NOTIFY_REMOVE_TARGET, { channel });

export type Delivery = ProcedureOutput<typeof NOTIFY_DELIVERIES>[number];
export const deliveries = (api: ApiClient, notificationId: string, signal?: AbortSignal): Promise<ApiResult<Delivery[]>> =>
  api.call(NOTIFY_DELIVERIES, { notificationId }, { signal });

export const channelStatus = (api: ApiClient, signal?: AbortSignal) => api.call(NOTIFY_CHANNELS, undefined, { signal });
export const mutePrefs = (api: ApiClient, signal?: AbortSignal) => api.call(NOTIFY_MUTE_PREFS, undefined, { signal });
export type PushKey = ProcedureOutput<typeof NOTIFY_PUSH_KEY>;
export const pushKey = (api: ApiClient, signal?: AbortSignal) => api.call(NOTIFY_PUSH_KEY, undefined, { signal });
export const targets = (api: ApiClient, signal?: AbortSignal) => api.call(NOTIFY_TARGETS, undefined, { signal });
export function setMute(api: ApiClient, channel: OutOfAppChannel, muted: boolean): Promise<ApiResult<MutePref[]>> {
  return api.call(
    NOTIFY_SET_MUTE,
    { channel, muted },
    {
      accept: parsesAs(
        notifyPrefsSchema.refine(
          (rows) => rows.some((row) => row.channel === channel && row.muted === muted),
          'Returned preference does not match',
        ),
      ),
    },
  );
}

export type CategoryId = (typeof CATEGORY_IDS)[number];
export type CategoryChannel = (typeof CATEGORY_CHANNELS)[number];
export type CategoryPrefRow = z.infer<typeof categoryRowSchema>;

export const categoryPrefs = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<CategoryPrefRow[]>> =>
  api.call(NOTIFY_CATEGORY_PREFS, undefined, { signal });

export function setCategoryPref(
  api: ApiClient,
  cell: { category: CategoryId; channel: CategoryChannel; enabled: boolean },
): Promise<ApiResult<{ rows: CategoryPrefRow[]; locked: boolean }>> {
  return api.call(NOTIFY_SET_CATEGORY_PREF, {
    ...cell,
    clientRequestId: `catpref:${cell.category}:${cell.channel}:${cell.enabled}:${crypto.randomUUID()}`,
  });
}

export const NOTIFICATIONS_CHANGED = 'intafaced:notifications-changed';
export const announceChange = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

export type AlertKind = (typeof ALERT_KINDS)[number];
export type AlertDirection = 'above' | 'below';
export type AlertCondition = (typeof ALERT_CONDITIONS)[number];

export type AlertSource = (typeof ALERT_SOURCES)[number];

export type PriceAlert = z.infer<typeof priceAlertSchema>;
export type AlertFrequency = 'once' | 'every_crossing';

export type AlertEvaluation = z.infer<typeof alertEvaluationSchema>;

export type AlertList = ProcedureOutput<typeof NOTIFY_ALERTS>;

export const listAlerts = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<AlertList>> =>
  api.call(NOTIFY_ALERTS, { limit: 100 }, { signal });

export interface AlertIntent {
  marketId: string;
  venue?: boolean;
  direction: AlertDirection;
  targetPrice: string;
  condition?: AlertCondition;
  name?: string;
  message?: string;
  expiresAt?: string;
  extras?: AlertExtra[];
  frequency?: AlertFrequency;
  source?: AlertSource;
  channels?: AlertChannel[];
  webhookUrl?: string;
}

const ALERT_CHANNELS = ['email', 'push'] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];

export type AlertExtra = NonNullable<PriceAlert['extras']>[number];

export const directionOfCondition = (condition: AlertCondition): AlertDirection =>
  condition === 'less_than' || condition === 'crossing_down' ? 'below' : 'above';
export const isCrossing = (condition: AlertCondition): boolean =>
  condition === 'crossing' || condition === 'crossing_up' || condition === 'crossing_down';
const levelOfDirection = (direction: AlertDirection): AlertCondition => (direction === 'above' ? 'greater_than' : 'less_than');

export function isIntent(
  row: Pick<PriceAlert, 'kind' | 'marketId' | 'direction' | 'targetPrice'> &
    Partial<
      Pick<
        PriceAlert,
        'market' | 'condition' | 'name' | 'message' | 'expiresAt' | 'extras' | 'frequency' | 'source' | 'channels' | 'webhookUrl'
      >
    >,
  intent: AlertIntent,
): boolean {
  const wanted = intent.condition ?? levelOfDirection(intent.direction);
  const stored = row.condition ?? levelOfDirection(row.direction);
  return (
    row.kind === 'price' &&
    row.marketId === intent.marketId &&
    (row.market?.kind ?? 'ours') === (intent.venue ? 'venue' : 'ours') &&
    stored === wanted &&
    canonicalPrice(row.targetPrice) === canonicalPrice(intent.targetPrice) &&
    (row.frequency ?? 'once') === (intent.frequency ?? 'once') &&
    (row.source ?? 'mark') === (intent.source ?? 'mark') &&
    (intent.channels === undefined || sameChannels(row.channels ?? null, intent.channels)) &&
    (intent.webhookUrl === undefined || row.webhookUrl === normalisedUrl(intent.webhookUrl)) &&
    (intent.name === undefined || (row.name ?? '') === intent.name) &&
    (intent.message === undefined || (row.message ?? '') === intent.message) &&
    (intent.expiresAt === undefined || (row.expiresAt != null && Date.parse(row.expiresAt) === Date.parse(intent.expiresAt))) &&
    sameExtras(row.extras ?? [], intent.extras ?? [])
  );
}

function sameChannels(stored: readonly string[] | null, wanted: readonly string[]): boolean {
  return stored !== null && stored.length === wanted.length && wanted.every((c) => stored.includes(c));
}

function normalisedUrl(raw: string): string {
  try {
    return new URL(raw.trim()).toString();
  } catch {
    return raw.trim();
  }
}

function sameExtras(a: readonly AlertExtra[], b: readonly AlertExtra[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => x.condition === b[i]!.condition && canonicalPrice(x.targetPrice) === canonicalPrice(b[i]!.targetPrice))
  );
}

export function canonicalPrice(raw: string): string {
  const [whole = '', fraction = ''] = raw.trim().replace(/^\+/, '').split('.');
  const int = whole.replace(/^0+(?=\d)/, '') || '0';
  const frac = fraction.replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

export function createPriceAlert(
  api: ApiClient,
  intent: AlertIntent,
  userId: string,
): Promise<ApiResult<{ alert: PriceAlert; evaluation: AlertEvaluation }>> {
  return api.call(
    NOTIFY_CREATE_ALERT,
    {
      kind: 'price',
      ...(intent.venue ? { market: { kind: 'venue', symbol: intent.marketId } } : { marketId: intent.marketId }),
      direction: intent.direction,
      targetPrice: intent.targetPrice,
      ...(intent.condition ? { condition: intent.condition } : {}),
      ...(intent.name ? { name: intent.name } : {}),
      ...(intent.message ? { message: intent.message } : {}),
      ...(intent.expiresAt ? { expiresAt: intent.expiresAt } : {}),
      ...(intent.extras && intent.extras.length > 0 ? { extras: intent.extras } : {}),
      ...(intent.frequency && intent.frequency !== 'once' ? { frequency: intent.frequency } : {}),
      ...(intent.source && intent.source !== 'mark' ? { source: intent.source } : {}),
      ...(intent.channels ? { channels: intent.channels } : {}),
      ...(intent.webhookUrl ? { webhookUrl: intent.webhookUrl } : {}),
    },
    {
      accept: parsesAs(
        createAlertReplySchema.extend({
          alert: createAlertReplySchema.shape.alert.refine(
            (row) => row.userId === userId && row.status === 'active' && row.firedAt === null && isIntent(row, intent),
            'Returned alert does not match',
          ),
        }),
      ),
    },
  );
}

export function cancelPriceAlert(
  api: ApiClient,
  id: string,
  userId: string,
): Promise<ApiResult<{ cancelled: boolean; alert: PriceAlert | null }>> {
  return api.call(
    NOTIFY_CANCEL_ALERT,
    { id },
    {
      accept: parsesAs(
        cancelAlertReplySchema
          .extend({
            alert: priceAlertSchema.refine((row) => row.id === id && row.userId === userId, 'Returned alert does not match').nullable(),
          })
          .refine((data) => data.cancelled === (data.alert?.status === 'cancelled'), 'Inconsistent cancel answer'),
      ),
    },
  );
}

export interface AlertEdit {
  targetPrice?: string;
  condition?: AlertCondition;
  name?: string | null;
  message?: string | null;
  expiresAt?: string | null;
  source?: AlertSource;
  frequency?: AlertFrequency;
}

const sameInstant = (a: string | null, b: string | null) => (a === null || b === null ? a === b : Date.parse(a) === Date.parse(b));

export function updatePriceAlert(api: ApiClient, id: string, edit: AlertEdit, userId: string): Promise<ApiResult<{ alert: PriceAlert }>> {
  return api.call(
    NOTIFY_UPDATE_ALERT,
    { id, ...edit },
    {
      accept: parsesAs(
        updateAlertReplySchema.extend({
          alert: updateAlertReplySchema.shape.alert.refine(
            (row) =>
              row.id === id &&
              row.userId === userId &&
              (edit.targetPrice === undefined || canonicalPrice(row.targetPrice) === canonicalPrice(edit.targetPrice)) &&
              (edit.condition === undefined || row.condition === edit.condition) &&
              (edit.name === undefined || (row.name ?? null) === edit.name) &&
              (edit.message === undefined || (row.message ?? null) === edit.message) &&
              (edit.source === undefined || (row.source ?? 'mark') === edit.source) &&
              (edit.frequency === undefined || (row.frequency ?? 'once') === edit.frequency) &&
              (edit.expiresAt === undefined || sameInstant(row.expiresAt ?? null, edit.expiresAt)),
            'Returned alert does not match',
          ),
        }),
      ),
    },
  );
}

export function setPriceAlertActive(
  api: ApiClient,
  id: string,
  active: boolean,
  userId: string,
): Promise<ApiResult<{ changed: boolean; alert: PriceAlert }>> {
  return api.call(
    NOTIFY_SET_ALERT_ACTIVE,
    { id, active },
    {
      accept: parsesAs(
        setAlertActiveReplySchema.extend({
          alert: setAlertActiveReplySchema.shape.alert.refine(
            (row) => row.id === id && row.userId === userId,
            'Returned alert does not match',
          ),
        }),
      ),
    },
  );
}

/** Its detail is the order whose review just opened, or that somebody just answered, if that is what changed. */
export const WAITS_CHANGED = 'intafaced:waits-changed';
const announced = <T>(result: ApiResult<T>, answered: string | null = null): ApiResult<T> => {
  if (result.ok) window.dispatchEvent(new CustomEvent(WAITS_CHANGED, { detail: answered }));
  return result;
};

/**
 * Takes an order that waited, to send it. Our service gives it to one try only, and `by` is that try's name. Unread: nobody can say who has
 * it, so nothing may go out.
 */
export async function takeWait(api: ApiClient, id: string, by: string): Promise<'taken' | 'answered' | 'moved' | 'unread'> {
  const input = { id, answer: 'opened', by } as const;
  const taken = announced(
    await api.call(NOTIFY_ANSWER_WAIT, input, { accept: ({ alert }) => alert.wait?.answer === 'opened' && alert.wait.by === by }),
    id,
  );
  if (taken.ok) return 'taken';
  const said = `${taken.code ?? ''} ${taken.message}`;
  if (said.includes(WAIT_MOVED)) return 'moved';
  return said.includes(WAIT_ANSWERED) || said.includes('alert.not_found') ? 'answered' : 'unread';
}
/** That try sent nothing, so the order asks again. One that our service keeps no more isn't that try's either. */
export async function tellNotSent(api: ApiClient, id: string, by: string): Promise<ApiResult<unknown>> {
  const said = announced(await api.call(NOTIFY_ANSWER_WAIT, { id, answer: 'not_sent', by }));
  return !said.ok && `${said.code ?? ''} ${said.message}`.includes('alert.not_found') ? { ok: true, data: null } : said;
}
export const giveBackWait = async (api: ApiClient, id: string, by: string): Promise<boolean> => (await tellNotSent(api, id, by)).ok;

/** Its review is open here, so its message stops asking. The order itself stays on the list until it is answered. */
export const waitReviewOpens = (id: string): void => void window.dispatchEvent(new CustomEvent(WAITS_CHANGED, { detail: id }));

export type NewWait = ProcedureInput<typeof NOTIFY_CREATE_WAIT>;
const sortedPlan = (plan: NewWait['wait']['plan']) => JSON.stringify(Object.entries(plan).sort(([a], [b]) => a.localeCompare(b)));
/** The same order, agreed for the same position, that still waits. */
const waitsAs =
  ({ symbol, direction, targetPrice, wait }: NewWait) =>
  (row: PriceAlert): boolean =>
    row.status === 'active' &&
    (!row.expiresAt || Date.parse(row.expiresAt) > Date.now()) &&
    row.marketId === symbol &&
    row.direction === direction &&
    canonicalPrice(row.targetPrice) === canonicalPrice(targetPrice) &&
    !!row.wait &&
    !row.wait.fired &&
    !row.wait.answer &&
    row.wait.frame === wait.frame &&
    row.wait.owner === wait.owner &&
    row.wait.held === wait.held &&
    sortedPlan(row.wait.plan) === sortedPlan(wait.plan);

/**
 * An order that waits: a price alert that carries what to prepare. The answer to writing it can get lost while it was written, so it is
 * looked for on our service's list first and once more when no answer came: the next press finds it there and writes no second one.
 */
export async function createWait(api: ApiClient, wait: NewWait, userId: string): Promise<ApiResult<{ alert: PriceAlert }>> {
  const there = async (): Promise<ApiResult<{ alert: PriceAlert | null }>> => {
    const rows = await listAlerts(api);
    return rows.ok ? { ok: true, data: { alert: rows.data.items.find(waitsAs(wait)) ?? null } } : rows;
  };
  const before = await there();
  if (!before.ok) return before;
  if (before.data.alert) return announced({ ok: true, data: { alert: before.data.alert } });
  const made = await api.call(NOTIFY_CREATE_WAIT, wait, {
    accept: ({ alert }) => alert.userId === userId && alert.status === 'active' && alert.wait?.sentence === wait.wait.sentence,
  });
  if (made.ok || !['uncertain', 'invalid_response', 'unreachable'].includes(made.reason)) return announced(made);
  const after = await there();
  return after.ok && after.data.alert ? announced({ ok: true, data: { alert: after.data.alert } }) : made;
}

export const answerWait = async (api: ApiClient, id: string, answer: 'opened' | 'passed'): Promise<ApiResult<{ alert: PriceAlert }>> =>
  announced(await api.call(NOTIFY_ANSWER_WAIT, { id, answer }), id);

export const deletePriceAlert = (api: ApiClient, id: string): Promise<ApiResult<{ deleted: boolean }>> =>
  api.call(NOTIFY_DELETE_ALERT, { id });

export type WebhookCause = (typeof WEBHOOK_CAUSES)[number];
export type WebhookAttempt = z.infer<typeof webhookAttemptSchema>;

export type AlertTrigger = z.infer<typeof alertTriggerSchema>;

export type WebhookPolicy = ProcedureOutput<typeof NOTIFY_ALERT_WEBHOOK_POLICY>;
export const readWebhookPolicy = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<WebhookPolicy>> =>
  api.call(NOTIFY_ALERT_WEBHOOK_POLICY, undefined, { signal });
export type AlertTriggerPage = ProcedureOutput<typeof NOTIFY_ALERT_TRIGGERS>;

export const listAlertTriggers = (
  api: ApiClient,
  args: { alertId?: string; limit: number },
  signal?: AbortSignal,
): Promise<ApiResult<AlertTriggerPage>> =>
  api.call(
    NOTIFY_ALERT_TRIGGERS,
    { limit: args.limit, ...(args.alertId ? { alertId: args.alertId } : {}) },
    {
      signal,
    },
  );

export type AlertQuota = ProcedureOutput<typeof NOTIFY_ALERT_QUOTA>;

export const readAlertQuota = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<AlertQuota>> =>
  api.call(NOTIFY_ALERT_QUOTA, undefined, { signal });

export interface WatchlistIntent {
  marketIds: string[];
  direction: AlertDirection;
  condition: AlertCondition;
  targetPrice: string;
}

export function createPriceAlerts(
  api: ApiClient,
  intent: WatchlistIntent,
  userId: string,
): Promise<ApiResult<{ alerts: PriceAlert[]; evaluation: AlertEvaluation }>> {
  const wanted = [...new Set(intent.marketIds)].sort();
  return api.call(
    NOTIFY_CREATE_ALERTS,
    {
      marketIds: intent.marketIds,
      direction: intent.direction,
      condition: intent.condition,
      targetPrice: intent.targetPrice,
    },
    {
      accept: parsesAs(
        createAlertsReplySchema.extend({
          alerts: createAlertsReplySchema.shape.alerts.refine(
            (rows) =>
              rows.every(
                (row) =>
                  row.userId === userId &&
                  row.kind === 'price' &&
                  row.status === 'active' &&
                  row.firedAt === null &&
                  canonicalPrice(row.targetPrice) === canonicalPrice(intent.targetPrice) &&
                  (row.condition ?? levelOfDirection(row.direction)) === intent.condition,
              ) && JSON.stringify(rows.map((row) => row.marketId).sort()) === JSON.stringify(wanted),
            'Returned alerts do not match',
          ),
        }),
      ),
    },
  );
}

const WATCH_RULE_SYNC_CODES = [
  'identity.watchlists_unavailable',
  'alert.watchlist_not_found',
  'alert.markets_unavailable',
  'alert.quota_reached',
  'notify.alert_quota_unset',
  'alert.watchlist_sync_failed',
] as const;
export type WatchRuleSyncCode = (typeof WATCH_RULE_SYNC_CODES)[number];

export type WatchRule = z.infer<typeof watchRuleSchema>;

export const listWatchRules = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<{ items: WatchRule[] }>> =>
  api.call(NOTIFY_WATCHLIST_ALERTS, undefined, { signal });

export interface FollowIntent {
  listId: string;
  condition: AlertCondition;
  targetPrice: string;
}

export function createWatchRule(
  api: ApiClient,
  intent: FollowIntent,
  userId: string,
): Promise<ApiResult<{ rule: WatchRule; alerts: PriceAlert[] }>> {
  return api.call(
    NOTIFY_CREATE_WATCHLIST_ALERT,
    { listId: intent.listId, condition: intent.condition, targetPrice: intent.targetPrice },
    {
      accept: parsesAs(
        createWatchRuleReplySchema.refine(
          ({ rule, alerts }) =>
            rule.listId === intent.listId &&
            rule.condition === intent.condition &&
            canonicalPrice(rule.targetPrice) === canonicalPrice(intent.targetPrice) &&
            alerts.every(
              (row) =>
                row.userId === userId &&
                row.kind === 'price' &&
                row.status === 'active' &&
                row.condition === intent.condition &&
                canonicalPrice(row.targetPrice) === canonicalPrice(intent.targetPrice),
            ) &&
            JSON.stringify(alerts.map((row) => row.marketId).sort()) === JSON.stringify([...rule.markets].sort()),
          'Returned alerts do not match',
        ),
      ),
    },
  );
}

export const stopWatchRule = (api: ApiClient, id: string): Promise<ApiResult<{ rule: WatchRule | null }>> =>
  api.call(
    NOTIFY_STOP_WATCHLIST_ALERT,
    { id },
    {
      accept: parsesAs(
        stopWatchRuleReplySchema.refine(
          ({ rule }) => rule === null || (rule.id === id && rule.status === 'stopped'),
          'Returned rule does not match',
        ),
      ),
    },
  );
