/** What makes, changes and pauses a price alert. No first screen needs it, so only a file that is loaded later may import it (`next/live/alerts-change.ts`). */
import { NOTIFY_CREATE_ALERT, NOTIFY_SET_ALERT_ACTIVE, NOTIFY_UPDATE_ALERT } from '@intafaced/contracts/notify-notify-procedures';
import { createAlertReplySchema, setAlertActiveReplySchema, updateAlertReplySchema } from '@intafaced/contracts/notify-room';
import { parsesAs, type ApiClient, type ApiResult } from '../../../shared/api';
import {
  canonicalPrice,
  isIntent,
  type AlertCondition,
  type AlertEvaluation,
  type AlertFrequency,
  type AlertIntent,
  type AlertSource,
  type PriceAlert,
} from './notify-api';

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
