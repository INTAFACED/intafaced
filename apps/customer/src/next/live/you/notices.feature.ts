import type { Feature } from '../../feature';

export default {
  name: 'Messages and how they arrive',
  called: [
    'notifications',
    'inbox',
    'push',
    'email notices',
    'telegram',
    'notice settings',
    'fill notice',
    'phone message',
    'order filled message',
  ],
  for: 'Collects what happened while somebody was away, and reaches them the way they chose.',
  never: [
    'A way we can’t send by is said, never offered.',
    'Sent, taken by the gateway and read are three different things.',
    'In any doubt a phone shows no amounts.',
  ],
  note: 'A phone gets dangers always, fills, ready orders and alerts by choice, and never a deposit.',
  reads: ['account', 'order', 'alert'],
  changes: ['message', 'setup'],
  does: ['person:tell me by', 'person:tell me about'],
  on: { desktop: 'apps/customer/src/next/ui/you/news.tsx', phone: 'apps/customer/src/next/ui/you/news.tsx' },
  code: [
    'apps/customer/src/next/live/you/inbox.ts',
    'apps/customer/src/next/live/you/telling.ts',
    'apps/customer/src/next/live/you/telling-words.ts',
    'services/svc-notify/src/notify-service.ts',
    'services/svc-notify/src/channels/channel.ts',
    'apps/customer/public/push-sw.js',
  ],
  proof: [
    'apps/customer/src/next/live/you/telling-push.test.ts',
    'services/svc-notify/src/channels.test.ts',
    'apps/customer/tests/real-app/next-news.pw.mjs',
  ],
} satisfies Feature;
