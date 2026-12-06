/**
 * The person's alerts on the perp desk, read once for the alerts panel and every chart that draws them: an alert saved in
 * the panel shows on the charts at once, and one dragged on a chart reads the same in the panel.
 */
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import type { ApiClient } from '../../../shared/api';
import { alertSymbolOf } from '../../charts/alerts/chart-alerts';
import { listAlerts, listAlertTriggers, type AlertCondition, type AlertTrigger, type PriceAlert } from '../../notifications/notify-api';

/** An alert leaves the chart when it fires, which nothing on the desk does: read again this often. */
const ALERTS_POLL_MS = 30_000;

export const useDeskAlerts = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlerts(api, signal), `desk-alerts:${userId}`, ALERTS_POLL_MS);

const ACTIVITY_LIMIT = 50;

/** The log of every firing, which a repeating alert has several of. */
export const useDeskTriggers = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlertTriggers(api, { limit: ACTIVITY_LIMIT }, signal), `desk-alert-triggers:${userId}`, ALERTS_POLL_MS);

/** A stored alert's condition; one stored before conditions existed is the level its direction names. */
export const conditionOf = (row: PriceAlert): AlertCondition => row.condition ?? (row.direction === 'below' ? 'less_than' : 'greater_than');

export type Firing = { key: string; symbol: string; condition: AlertCondition; targetPrice: string; firedAt: string };

/**
 * Every alert that fired, newest first: the log's firings, and each fired alert the log does not hold (read a moment ago,
 * or the platform keeps none), so an alert that leaves the open list is here at once.
 */
export function firingsOf(alerts: readonly PriceAlert[], log: readonly AlertTrigger[]): Firing[] {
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
