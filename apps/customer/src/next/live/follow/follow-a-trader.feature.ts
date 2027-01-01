import type { Feature } from '../../feature';

export default {
  name: 'Follow a trader',
  called: ['follow', 'copy trading', 'copy a trader', 'follow somebody'],
  for: 'Shows what following a public trader would really have left after every cost, and follows them without real money.',
  never: [
    'What the follower keeps stands beside what the trader made.',
    'Whom somebody looks at stays private.',
    'A copy trades only inside the limits that were agreed, on an account of its own.',
  ],
  reads: ['account', 'price', 'balance'],
  changes: ['idea', 'balance'],
  rooms: ['follow'],
  on: { desktop: 'apps/customer/src/next/ui/follow/index.tsx', phone: 'apps/customer/src/next/ui/follow/phone.tsx' },
  code: [
    'apps/customer/src/next/live/follow/index.ts',
    'apps/customer/src/next/ui/follow/index.tsx',
    'apps/customer/src/next/ui/follow/copy.tsx',
    'apps/customer/src/next/ui/follow/phone.tsx',
    'services/svc-follow/src',
    'packages/follow-sum/src',
  ],
  proof: [
    'apps/customer/src/next/live/follow/follow.test.ts',
    'apps/customer/src/next/ui/follow/copy.test.tsx',
    'packages/follow-sum/src/adds-up.property.test.ts',
    'services/svc-follow/src/answer.test.ts',
  ],
} satisfies Feature;
