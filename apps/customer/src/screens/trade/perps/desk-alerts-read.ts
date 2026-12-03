/**
 * The person's alerts on the perp desk, read once for the alerts panel and every chart that draws them: an alert saved in
 * the panel shows on the charts at once, and one dragged on a chart reads the same in the panel.
 */
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import type { ApiClient } from '../../../shared/api';
import { listAlerts } from '../../notifications/notify-api';

/** An alert leaves the chart when it fires, which nothing on the desk does: read again this often. */
const ALERTS_POLL_MS = 30_000;

export const useDeskAlerts = (api: ApiClient, userId: string) =>
  useVenueRead((signal) => listAlerts(api, signal), `desk-alerts:${userId}`, ALERTS_POLL_MS);
