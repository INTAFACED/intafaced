import { defineProcedure } from './procedure.js';
import { notifyReconAlertFeedInputSchema, notifyReconAlertFeedSchema } from './ops-reconciliation-alerts.js';

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc' } as const;

export const NOTIFY_RECONCILIATION_ALERT_FEED_LIST = defineProcedure({
  ...base,
  name: 'notify.reconciliationAlertFeed.list',
  kind: 'query',
  path: 'reconciliationAlertFeed.list',
  access: { caller: 'scope', scope: 'admin:read', module: 'notify' },
  refusals: {},
  input: notifyReconAlertFeedInputSchema,
  output: notifyReconAlertFeedSchema,
  samples: [
    { verdict: 'accept', input: { alertId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
