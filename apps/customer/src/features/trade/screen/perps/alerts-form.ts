import { compareDecimal } from '../../../../data/decimal';
import {
  directionOfCondition,
  isCrossing,
  type AlertCondition,
  type AlertEdit,
  type AlertFrequency,
  type AlertIntent,
  type AlertQuota,
  type AlertSource,
  type PriceAlert,
} from '../../../notifications';
import { conditionOf } from './desk-alerts-read';
import { isPrice } from './price-step';

const DAY_MS = 86_400_000;
const CLOCK_SKEW_MS = 60_000;
const UNTIL_DAYS = [1, 7, 30] as const;

export type AlertUntil = 'none' | 'kept' | `${(typeof UNTIL_DAYS)[number]}`;

export interface AlertFields {
  condition: AlertCondition;
  price: string;
  frequency: AlertFrequency;
  source: AlertSource;
  until: AlertUntil;
  note: string;
}

export interface AlertOffer {
  repeats: boolean;
  until: readonly AlertUntil[];
  noteLength: number | null;
}

export function offerOf(quota: AlertQuota | null): AlertOffer {
  const limits = quota?.limits;
  const days = limits?.expiryDays ?? 0;
  return {
    repeats: limits?.frequencies.includes('every_crossing') ?? false,
    until: days > 0 ? ['none', ...UNTIL_DAYS.filter((one) => one <= days).map((one) => `${one}` as const)] : [],
    noteLength: limits?.textLength ?? null,
  };
}

const CROSSING = {
  greater_than: 'crossing_up',
  less_than: 'crossing_down',
  crossing_up: 'crossing_up',
  crossing_down: 'crossing_down',
  crossing: 'crossing',
} as const satisfies Record<AlertCondition, AlertCondition>;
export const asCrossing = (condition: AlertCondition): AlertCondition => CROSSING[condition];

export function triggerToward(price: string, now: string | null, fallback: AlertCondition): AlertCondition {
  const side = isPrice(price) && now !== null ? compareDecimal(price.trim(), now) : null;
  if (side === null || side === 0) return fallback;
  const condition = side > 0 ? 'greater_than' : 'less_than';
  return isCrossing(fallback) ? asCrossing(condition) : condition;
}

export function alreadyThere({ condition, price, source }: AlertFields, mark: string | null): boolean {
  if (source !== 'mark' || mark === null || !isPrice(price)) return false;
  const side = compareDecimal(mark, price.trim());
  if (side === null) return false;
  return condition === 'greater_than' ? side >= 0 : condition === 'less_than' && side <= 0;
}

const isOver = (row: PriceAlert): boolean => row.status === 'expired' || (row.expiresAt != null && Date.parse(row.expiresAt) <= Date.now());

export const fieldsOf = (row: PriceAlert): AlertFields => ({
  condition: conditionOf(row),
  price: row.targetPrice,
  frequency: row.frequency ?? 'once',
  source: row.source ?? 'mark',
  until: row.expiresAt == null || isOver(row) ? 'none' : 'kept',
  note: row.message ?? '',
});

export function untilIso(until: AlertUntil, kept: string | null, longestDays: number | null, now: number): string | null {
  if (until === 'none') return null;
  if (until === 'kept') return kept;
  const end = now + Number(until) * DAY_MS;
  return new Date(longestDays === null ? end : Math.min(end, now + longestDays * DAY_MS - CLOCK_SKEW_MS)).toISOString();
}

export function createIntent(
  fields: AlertFields,
  market: Pick<AlertIntent, 'marketId' | 'venue'>,
  expiresAt: string | null,
  copied: PriceAlert | null,
): AlertIntent {
  const note = fields.note.trim();
  return {
    ...market,
    condition: fields.condition,
    direction: directionOfCondition(fields.condition),
    targetPrice: fields.price.trim(),
    ...(fields.frequency === 'once' ? {} : { frequency: fields.frequency }),
    ...(fields.source === 'mark' ? {} : { source: fields.source }),
    ...(expiresAt === null ? {} : { expiresAt }),
    ...(note === '' ? {} : { message: note }),
    ...(copied?.name ? { name: copied.name } : {}),
    ...(copied?.extras?.length ? { extras: copied.extras } : {}),
    ...(copied?.channels ? { channels: copied.channels } : {}),
    ...(copied?.webhookUrl ? { webhookUrl: copied.webhookUrl } : {}),
  };
}

export function editOf(row: PriceAlert, fields: AlertFields, expiresAt: string | null): AlertEdit {
  const before = fieldsOf(row);
  const note = fields.note.trim();
  return {
    targetPrice: fields.price.trim(),
    condition: fields.condition,
    ...(fields.frequency === before.frequency ? {} : { frequency: fields.frequency }),
    ...(fields.source === before.source ? {} : { source: fields.source }),
    ...(note === before.note.trim() ? {} : { message: note === '' ? null : note }),
    ...(fields.until === 'kept' || (expiresAt === null && row.expiresAt == null) ? {} : { expiresAt }),
  };
}
