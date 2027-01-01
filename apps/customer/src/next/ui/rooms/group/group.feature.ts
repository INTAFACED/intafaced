import type { Feature } from '../../../feature';

export default {
  name: 'A leader’s trading group',
  called: ['invite link', 'join link', 'group link', 'trading group', 'leader', 'partner desk link'],
  for: 'One link from a leader’s group into the app: who invites, what a trade pays them, one press to join, and the first trade.',
  never: [
    'Nobody joins on terms they didn’t read, and a leader’s new terms wait for their yes.',
    'A leader never sees a member’s trades or address.',
    'The link survives signing up, another tab and a day.',
  ],
  note: 'The room is offered only to who is invited or in. What a trade pays is worked out where the order gets its fee, in svc-trade.',
  reads: ['permission', 'account', 'setup'],
  rooms: ['more'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/group/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/group/phone.tsx' },
  code: [
    'apps/customer/src/next/live/rooms/group/index.ts',
    'apps/customer/src/next/base/invited.ts',
    'apps/customer/src/next/places.ts#joinIn',
    'services/svc-trade/src/partner-desk/groups.ts',
    'services/svc-partner-desk/src/domain/in-app.ts',
  ],
  proof: [
    'apps/customer/src/next/live/rooms/group/index.test.ts',
    'apps/customer/src/next/base/invited.test.ts',
    'apps/customer/src/next/places.test.ts',
    'services/svc-trade/src/partner-desk/groups.test.ts',
    'services/svc-partner-desk/test/e2e/in-app.test.ts',
  ],
} satisfies Feature;
