import type { Feature } from '../../feature';

export default {
  name: 'Several targets',
  called: ['targets', 'take profits', 'scale out', 'partial take profit'],
  for: 'Take the profit of one trade in parts: each target closes its own share at its own price, and the stop guards what is left.',
  never: [
    'Together they never close more than the trade.',
    'The exchange holds each as its own order (severalTargets). Refused in words where it takes one.',
    'Moving one never touches the others.',
    'When a part of the trade closes at the market, each goes on closing the same share of what is left, and the review says so.',
  ],
  note: 'Shares are of the size known then, in whole steps. The last takes what rounding leaves, only where they close all.',
  reads: ['position', 'price', 'permission'],
  changes: ['protection', 'order'],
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
