import type { Feature } from '../../feature';

export default {
  name: 'Share a trade',
  called: [
    'share pnl',
    'shared trade',
    'share a result',
    'share card',
    'copy this trade',
    'share',
    'picture of a trade',
    'trade link',
    'take over a trade',
  ],
  for: 'Makes a picture or a link of a trade, and lets somebody else review the same trade as their own.',
  never: ['The link shows what it gives away first.', 'Taking it over makes a draft: size and stop go through the review.'],
  reads: ['result', 'position'],
  changes: ['ticket'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Shared.tsx', phone: 'apps/customer/src/next/ui/phone/taken.tsx#ShareTrade' },
  code: [
    'apps/customer/src/next/live/shared.ts',
    'apps/customer/src/next/ui/desk/parts/Shared.tsx',
    'apps/customer/src/next/base/card/facts.ts',
    'apps/customer/src/next/plug/shared.ts',
  ],
  proof: [
    'apps/customer/src/next/live/shared.test.ts',
    'apps/customer/src/next/base/card/facts.test.ts',
    'apps/customer/tests/real-app/next-shared-venue.pw.mjs',
  ],
} satisfies Feature;
