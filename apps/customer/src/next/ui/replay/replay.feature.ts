import type { Feature } from '../../feature';

export default {
  name: 'Replay a trade',
  called: ['replay', 'what if i had', 'twin future', 'other exit'],
  for: 'Plays an ended trade again with one decision changed, beside what really happened.',
  never: ['It never touches the account.', 'What wasn’t recorded is said, not made up.'],
  note: 'It comes by itself: after a loss, and once for the largest loss of the time that “Since you left” and the day tell of.',
  reads: ['result', 'price'],
  rooms: ['replay'],
  on: { desktop: 'apps/customer/src/next/ui/replay/index.tsx', phone: 'apps/customer/src/next/ui/replay/index.tsx' },
  code: [
    'apps/customer/src/next/live/replay.ts',
    'apps/customer/src/next/ui/replay/index.tsx',
    'apps/customer/src/next/plug/replay.ts',
    'services/svc-trade/src/venue/trade-replay.ts',
    'apps/customer/src/next/base/again.ts#worstOf',
  ],
  proof: [
    'apps/customer/src/next/base/again.test.tsx',
    'apps/customer/src/next/live/replay.test.ts',
    'apps/customer/src/next/ui/replay/replay-plug.test.ts',
    'services/svc-trade/src/venue/replay.test.ts',
    'apps/customer/tests/real-app/next-replay-venue.pw.mjs',
  ],
} satisfies Feature;
