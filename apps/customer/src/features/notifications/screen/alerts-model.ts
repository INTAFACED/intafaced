import type { ApiResult } from '../../../shared/api';
import {
  canonicalPrice,
  isIntent,
  type AlertCondition,
  type AlertEdit,
  type AlertSource,
  type AlertEvaluation,
  type AlertIntent,
  type PriceAlert,
} from './notify-api';

const PRICE_MAX = 64;

function validPrice(raw: string): boolean {
  const text = raw.trim();
  return text.length > 0 && text.length <= PRICE_MAX && /^\d+(\.\d+)?$/.test(text) && /[1-9]/.test(text);
}

export type PriceProblem = 'empty' | 'invalid';
export const priceProblem = (raw: string): PriceProblem | null => (raw.trim() === '' ? 'empty' : validPrice(raw) ? null : 'invalid');

export function expiryProblem(raw: string): 'invalid' | null {
  return raw.trim() === '' || Number.isFinite(new Date(raw).getTime()) ? null : 'invalid';
}
export const expiryIso = (raw: string): string | undefined =>
  raw.trim() === '' || expiryProblem(raw) ? undefined : new Date(raw).toISOString();

export type EvaluationNote = 'evalReady' | 'evalDark' | 'evalNoDelivery';
export function evaluationNote(evaluation: AlertEvaluation): EvaluationNote {
  if (evaluation.canFire) return 'evalReady';
  return evaluation.code === 'channel.not_configured' || evaluation.code === 'channel.disabled' ? 'evalNoDelivery' : 'evalDark';
}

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

export type CancelWords = 'cancelled' | 'alreadyFired' | 'alreadyCancelled' | 'notFound';
export function cancelWords(data: { cancelled: boolean; alert: Pick<PriceAlert, 'status'> | null }): CancelWords {
  if (data.cancelled) return 'cancelled';
  if (data.alert === null) return 'notFound';
  return data.alert.status === 'fired' ? 'alreadyFired' : 'alreadyCancelled';
}

export type ActiveWords = 'paused' | 'resumed' | 'expired' | 'alreadyFired' | 'alreadyCancelled';
export function activeWords(alert: Pick<PriceAlert, 'status'>): ActiveWords {
  switch (alert.status) {
    case 'stopped':
      return 'paused';
    case 'active':
      return 'resumed';
    case 'expired':
      return 'expired';
    case 'fired':
      return 'alreadyFired';
    case 'cancelled':
      return 'alreadyCancelled';
  }
}

export const canEdit = (alert: Pick<PriceAlert, 'status' | 'kind' | 'wait'>): boolean =>
  alert.kind === 'price' && !alert.wait && (alert.status === 'active' || alert.status === 'stopped');

export function editStart(alert: PriceAlert): {
  condition: AlertCondition;
  price: string;
  name: string;
  message: string;
  expires: string;
  source: AlertSource;
} {
  return {
    condition: alert.condition ?? (alert.direction === 'below' ? 'less_than' : 'greater_than'),
    price: alert.targetPrice,
    name: alert.name ?? '',
    message: alert.message ?? '',
    expires: alert.expiresAt ? localDateTime(alert.expiresAt) : '',
    source: alert.source ?? 'mark',
  };
}

function localDateTime(iso: string): string {
  const at = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export function editDiff(alert: PriceAlert, form: ReturnType<typeof editStart>): AlertEdit {
  const start = editStart(alert);
  const edit: AlertEdit = {};
  if (form.condition !== start.condition) edit.condition = form.condition;
  if (!samePrice(form.price, start.price)) edit.targetPrice = form.price.trim();
  if (form.name.trim() !== start.name) edit.name = form.name.trim() === '' ? null : form.name.trim();
  if (form.message.trim() !== start.message) edit.message = form.message.trim() === '' ? null : form.message.trim();
  if (form.source !== start.source) edit.source = form.source;
  if (form.expires !== start.expires) edit.expiresAt = form.expires.trim() === '' ? null : (expiryIso(form.expires) ?? null);
  return edit;
}

export const SOURCE_KEY = { mark: 'sourceMark', bid: 'sourceBid', ask: 'sourceAsk', last: 'sourceLast' } as const satisfies Record<
  AlertSource,
  string
>;

export type AlertStatusFilter = 'all' | PriceAlert['status'];
export type AlertSort = 'newest' | 'oldest' | 'price';
export interface AlertView {
  search: string;
  status: AlertStatusFilter;
  sort: AlertSort;
}
export const DEFAULT_VIEW: AlertView = { search: '', status: 'all', sort: 'newest' };

export function visibleAlerts(rows: readonly PriceAlert[], view: AlertView, label: (marketId: string) => string): PriceAlert[] {
  const needle = view.search.trim().toLowerCase();
  const kept = rows.filter((row) => {
    if (view.status !== 'all' && row.status !== view.status) return false;
    if (needle === '') return true;
    return [row.name ?? '', row.message ?? '', label(row.marketId), row.targetPrice].some((text) => text.toLowerCase().includes(needle));
  });
  const byTime = (a: PriceAlert, b: PriceAlert) => Date.parse(b.createdAt) - Date.parse(a.createdAt);
  const intPart = (value: string) => canonicalPrice(value).split('.')[0]!;
  const byPrice = (a: PriceAlert, b: PriceAlert) => {
    const x = canonicalPrice(a.targetPrice);
    const y = canonicalPrice(b.targetPrice);
    const xi = intPart(x);
    const yi = intPart(y);
    if (xi.length !== yi.length) return xi.length - yi.length;
    return x < y ? -1 : x > y ? 1 : 0;
  };
  return [...kept].sort(view.sort === 'oldest' ? (a, b) => -byTime(a, b) : view.sort === 'price' ? byPrice : byTime);
}

const samePrice = (a: string, b: string): boolean => canonicalPrice(a) === canonicalPrice(b);

export function createGate() {
  let open = false;
  return {
    enter(): boolean {
      if (open) return false;
      open = true;
      return true;
    },
    leave(): void {
      open = false;
    },
    get busy(): boolean {
      return open;
    },
  };
}
