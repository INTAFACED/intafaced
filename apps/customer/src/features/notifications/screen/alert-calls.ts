/** What makes, changes and ends an alert. What is read at every start is in `notify-api.ts`. */
import { createAlertReplySchema, setAlertActiveReplySchema, updateAlertReplySchema } from '@intafaced/contracts/notify-room';
import { sameWatch, type Watch } from '@intafaced/contracts/alert-watch';
import { parsesAs, type ApiClient, type ApiResult } from '../../../shared/api';
import {
  NOTIFY_CREATE_ALERT,
  NOTIFY_CREATE_WATCH,
  NOTIFY_UPDATE_ALERT,
  NOTIFY_SET_ALERT_ACTIVE,
  NOTIFY_ANSWER_WAIT,
  NOTIFY_DELETE_ALERT,
} from '@intafaced/contracts/notify-notify-procedures';
import {
  type AlertCondition,
  type AlertDirection,
  type PriceAlert,
  type AlertIntent,
  canonicalPrice,
  type AlertExtra,
  type AlertEvaluation,
  type AlertEdit,
  announced,
} from './notify-api';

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
        'watch' | 'market' | 'condition' | 'name' | 'message' | 'expiresAt' | 'extras' | 'frequency' | 'source' | 'channels' | 'webhookUrl'
      >
    >,
  intent: AlertIntent,
): boolean {
  if (intent.watch || row.watch)
    return (
      row.marketId === intent.marketId &&
      sameWatch(row.watch ?? null, intent.watch ?? null) &&
      (row.frequency ?? 'once') === (intent.frequency ?? 'once') &&
      (row.message ?? '') === (intent.message ?? '') &&
      (intent.expiresAt === undefined || (row.expiresAt != null && Date.parse(row.expiresAt) === Date.parse(intent.expiresAt)))
    );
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

export function createWatchAlert(
  api: ApiClient,
  intent: AlertIntent & { readonly watch: Watch },
  userId: string,
): Promise<ApiResult<{ alert: PriceAlert }>> {
  return api.call(
    NOTIFY_CREATE_WATCH,
    {
      symbol: intent.marketId,
      watch: intent.watch,
      ...(intent.message ? { message: intent.message } : {}),
      ...(intent.expiresAt ? { expiresAt: intent.expiresAt } : {}),
      ...(intent.frequency && intent.frequency !== 'once' ? { frequency: intent.frequency } : {}),
    },
    {
      accept: parsesAs(
        updateAlertReplySchema.extend({
          alert: updateAlertReplySchema.shape.alert.refine(
            (row) => row.userId === userId && isIntent(row, intent),
            'Returned alert does not match',
          ),
        }),
      ),
    },
  );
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
              (edit.watch === undefined || sameWatch(row.watch ?? null, edit.watch)) &&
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

export const answerWait = async (api: ApiClient, id: string, answer: 'opened' | 'passed'): Promise<ApiResult<{ alert: PriceAlert }>> =>
  announced(await api.call(NOTIFY_ANSWER_WAIT, { id, answer }), id);

export const deletePriceAlert = (api: ApiClient, id: string): Promise<ApiResult<{ deleted: boolean }>> =>
  api.call(NOTIFY_DELETE_ALERT, { id });
