import type { Feature } from '../feature';

export default {
  name: 'Status page',
  called: ['status', 'outage', 'is it down', 'is everything working', 'server status'],
  for: 'Tells anybody whether signing in, trading, deposits and withdrawals, and alerts work right now.',
  never: [
    'What nobody measured, or not lately, is not known and never called working.',
    'Nobody sets it by hand.',
    'Somebody who looks makes no service and no exchange work for it.',
  ],
  note: 'svc-edge measures. When our servers are gone as a whole, this page is gone with them.',
  on: { desktop: 'apps/customer/src/next/open/status.tsx', phone: 'apps/customer/src/next/open/status.tsx' },
  code: [
    'services/svc-edge/src/platform-status.ts',
    'packages/contracts/src/platform-status.ts',
    'apps/customer/src/next/open/index.tsx',
    'apps/customer/src/next/open/status-words.ts',
    'apps/customer/src/next/base/open-pages.ts',
  ],
  proof: ['services/svc-edge/src/platform-status.test.ts', 'apps/customer/src/next/open/status.test.tsx'],
} satisfies Feature;
