import type { Feature } from '../../feature';

export default {
  name: 'Several targets',
  called: ['targets', 'take profits', 'scale out', 'partial take profit'],
  for: 'Take the profit of one trade in parts: each target closes its own share at its own price, and the stop guards what is left.',
  never: [
    'Together they never close more than the trade.',
    'The exchange holds each as its own order. Refused where it takes one.',
    'Moving one never touches the others.',
    'After a market close of a part, each closes the same share of the rest.',
  ],
  note: 'Shares are in whole steps. The last takes what rounding leaves. What each makes adds up to the total shown.',
  reads: ['position', 'price', 'permission'],
  changes: ['protection', 'order'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/TargetRows.tsx', phone: 'apps/customer/src/next/ui/phone/forms.tsx#ExitForm' },
  code: [
    'apps/customer/src/next/base/targets.ts#standingAims',
    'apps/customer/src/next/base/use-targets.ts#useTargets',
    'apps/customer/src/next/live/orders/targets.ts#partsOf',
    'apps/customer/src/next/live/orders/rules.ts#targetsFor',
    'apps/customer/src/next/live/orders/rules.ts#sharesAfter',
    'apps/customer/src/features/trade/screen/futures/exits-with-entry.ts#exitLegName',
    'apps/customer/src/next/ui/desk/parts/TargetRows.tsx#TargetRow',
    'apps/customer/src/next/ui/columns/target-list.tsx#TargetList',
    'packages/venue-contracts/src/entry-exits.ts#entryWithExitsProblem',
    'packages/venue-practice/src/venue.ts#severalTargets',
  ],
  marks: ['severalTargets', 'manyTargets'],
  proof: [
    'apps/customer/src/next/live/orders/several-targets.test.ts',
    'apps/customer/src/next/base/targets.test.ts',
    'packages/venue-practice/src/practice.test.ts',
    'services/svc-trade/src/venue/entry-with-exits.test.ts',
  ],
} satisfies Feature;
