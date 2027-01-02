import type { ApiResult } from '../../../shared/api';
import type { AlertIntent, PriceAlert } from './notify-api';
import { isIntent } from './alert-calls';

export const findDuplicate = (rows: readonly PriceAlert[], intent: AlertIntent): PriceAlert | null =>
  rows.find((row) => row.status === 'active' && isIntent(row, intent)) ?? null;

export type Refusal =
  | 'signedOut'
  | 'notAllowed'
  | 'notOn'
  | 'priceMissing'
  | 'badRequest'
  | 'textRejected'
  | 'expiryRejected'
  | 'tooManyConditions'
  | 'repeatOff'
  | 'repeatRejected'
  | 'optionNotOn'
  | 'tooMany'
  | 'accountChanged'
  | 'unpublished'
  | 'notEditable'
  | 'quotaOff'
  | 'quotaReached'
  | 'notFound'
  | 'logOff'
  | 'webhookOff'
  | 'webhookRejected'
  | 'other';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export type Settled = { kind: 'unknown' } | { kind: 'refused'; refusal: Refusal };

export function settleFailure(failure: Failure): Settled {
  if (failure.reason === 'uncertain') return { kind: 'unknown' };
  if (/alert\.not_found/.test(`${failure.code ?? ''} ${failure.message}`)) return { kind: 'refused', refusal: 'notFound' };
  if (failure.reason === 'unauthorized') return { kind: 'refused', refusal: 'signedOut' };
  if (failure.reason === 'forbidden') return { kind: 'refused', refusal: 'notAllowed' };
  if (failure.reason === 'not_mounted' || failure.reason === 'not_supported') return { kind: 'refused', refusal: 'notOn' };
  if (failure.reason === 'aborted') return { kind: 'refused', refusal: 'accountChanged' };
  const said = `${failure.code ?? ''} ${failure.message}`;
  if (failure.status === 429) return { kind: 'refused', refusal: 'tooMany' };
  if (/alert\.price_unavailable/.test(said)) return { kind: 'refused', refusal: 'notOn' };
  if (/notify\.price_unset/.test(said)) return { kind: 'refused', refusal: 'priceMissing' };
  if (/notify\.alert_frequency_unset/.test(said)) return { kind: 'refused', refusal: 'repeatOff' };
  if (/alert\.frequency_(not_allowed|needs_crossing)/.test(said)) return { kind: 'refused', refusal: 'repeatRejected' };
  if (/alert\.too_many_conditions/.test(said)) return { kind: 'refused', refusal: 'tooManyConditions' };
  if (/notify\.alert_(text_limit|expiry_max|conditions_limit)_unset/.test(said)) return { kind: 'refused', refusal: 'optionNotOn' };
  if (/alert\.(text_too_long|message_placeholder_unknown)/.test(said)) return { kind: 'refused', refusal: 'textRejected' };
  if (/alert\.expiry_(in_past|too_far)/.test(said)) return { kind: 'refused', refusal: 'expiryRejected' };
  if (/notify\.alert_webhook_ports_unset/.test(said)) return { kind: 'refused', refusal: 'webhookOff' };
  if (/alert\.webhook_[a-z_]+/.test(said)) return { kind: 'refused', refusal: 'webhookRejected' };
  if (/notify\.alert_quota_unset/.test(said)) return { kind: 'refused', refusal: 'quotaOff' };
  if (/alert\.quota_reached/.test(said)) return { kind: 'refused', refusal: 'quotaReached' };
  if (/alert\.not_editable/.test(said)) return { kind: 'refused', refusal: 'notEditable' };
  if (/notify\.alert_trigger_log_retention_unset/.test(said)) return { kind: 'refused', refusal: 'logOff' };
  if (/alert\.(kind_unpublished|portfolio_view_unpublished)/.test(said)) return { kind: 'refused', refusal: 'unpublished' };
  if (failure.status === 400 || /BAD_REQUEST/.test(said)) return { kind: 'refused', refusal: 'badRequest' };
  if (failure.reason === 'unreachable' || failure.reason === 'invalid_response') return { kind: 'unknown' };
  return { kind: 'refused', refusal: 'other' };
}

export function settleUnknownCreate(before: ReadonlySet<string>, intent: AlertIntent, rows: readonly PriceAlert[]): PriceAlert | null {
  return rows.find((row) => !before.has(row.id) && row.status === 'active' && isIntent(row, intent)) ?? null;
}

export const canEdit = (alert: Pick<PriceAlert, 'status' | 'kind' | 'wait'>): boolean =>
  (alert.kind === 'price' || alert.kind === 'watch') && !alert.wait && (alert.status === 'active' || alert.status === 'stopped');
