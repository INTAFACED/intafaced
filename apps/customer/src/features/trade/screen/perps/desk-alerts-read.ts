import { useVenueRead } from '../../venue/shared-read';
import type { ApiClient } from '../../../../shared/api';
import { alertSymbolOf } from '../../../charts';
import { listAlerts, listAlertTriggers, type AlertCondition, type AlertTrigger, type PriceAlert } from '../../../notifications';

const ALERTS_POLL_MS = 30_000;

export const useDeskAlerts = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlerts(api, signal), `desk-alerts:${userId}`, ALERTS_POLL_MS);

const ACTIVITY_LIMIT = 50;

export const useDeskTriggers = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlertTriggers(api, { limit: ACTIVITY_LIMIT }, signal), `desk-alert-triggers:${userId}`, ALERTS_POLL_MS);

export const conditionOf = (row: PriceAlert): AlertCondition => row.condition ?? (row.direction === 'below' ? 'less_than' : 'greater_than');

export type Firing = { key: string; symbol: string; condition: AlertCondition; targetPrice: string; firedAt: string };

export function firingsOf(alerts: readonly PriceAlert[], read: readonly AlertTrigger[] | null): Firing[] {
  const log = read ?? [];
  const logged = new Set(log.map((one) => one.alertId));
  return [
    ...log.map((one) => ({ ...one, key: `${one.alertId}:${one.seq ?? 1}`, symbol: one.marketId })),
    ...alerts.flatMap((row) =>
      row.kind === 'price' && row.status === 'fired' && row.firedAt && !logged.has(row.id)
        ? [{ key: row.id, symbol: alertSymbolOf(row), condition: conditionOf(row), targetPrice: row.targetPrice, firedAt: row.firedAt }]
        : [],
    ),
  ].sort((a, b) => Date.parse(b.firedAt) - Date.parse(a.firedAt));
}
