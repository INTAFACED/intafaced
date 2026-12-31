import type { Feature } from '../feature';

export default {
  name: 'Price alerts',
  called: [
    'indicator alert',
    'liquidation alert',
    'whale alert',
    'large trade alert',
    'alert',
    'notify me when',
    'price alert',
    'funding alert',
    'tell me when',
  ],
  for: 'Tells a person when a market reaches a price, also while the app is closed.',
  never: [
    'It protects nothing and never sends an order.',
    'Only our service’s own answer makes it one that watches.',
    'It says when nobody could read the price.',
  ],
  note: 'The service knows funding, liquidation and whale alerts, but refuses all but price on an exchange’s market, and would judge funding by the mark.',
  reads: ['price', 'setup'],
  changes: ['alert', 'message'],
  rooms: ['alerts'],
  code: [
    'apps/customer/src/next/live/alerts.ts#createAlerts',
    'services/svc-notify/src/alerts/service.ts#assertListed',
    'services/svc-notify/src/alerts/service.ts#quoteRoute',
    'services/svc-notify/src/alerts/evaluate.ts',
    'apps/customer/src/next/ui/phone/forms.tsx#AlertForm',
    'apps/customer/src/next/ui/glass/stage-ask.ts',
  ],
  marks: ['SOURCED_ALERT_KINDS', 'NOTIFY_CREATE_ALERT'],
  proof: [
    'apps/customer/src/next/live/alerts.test.ts',
    'apps/customer/src/next/ui/glass/stage-alerts.test.tsx',
    'services/svc-notify/src/alerts/trade-http-mark.test.ts',
  ],
} satisfies Feature;
