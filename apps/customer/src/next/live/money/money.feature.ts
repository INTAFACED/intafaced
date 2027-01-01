import type { Feature } from '../../feature';

export default {
  name: 'Money',
  called: ['deposit', 'withdraw', 'move money', 'transfer', 'add money', 'cash out', 'top up'],
  for: 'Shows where the money lies and what may leave, and brings it in, moves it or takes it out.',
  never: [
    'A screen shows the plug’s figures and never adds one itself.',
    'Money between two own places counts once.',
    'What is borrowed never counts as theirs.',
    'What waits for a bill or a card purchase is never told as kept by the bank.',
    'What a stop or margin needs can’t leave unnoticed.',
    'A lost answer is asked about, never sent again.',
    'The wallet signs a withdrawal only for the amount, the address and the network that were reviewed.',
  ],
  reads: ['balance', 'transfer', 'position', 'spendable', 'permission'],
  changes: ['balance', 'transfer'],
  rooms: ['money'],
  does: ['money:move', 'plug:withdraw'],
  on: { desktop: 'apps/customer/src/next/ui/glass/money.tsx', phone: 'apps/customer/src/next/ui/phone/room-money.tsx' },
  code: [
    'apps/customer/src/next/plug/money.ts',
    'apps/customer/src/next/live/money/index.ts',
    'apps/customer/src/next/live/money/ways.ts',
    'apps/customer/src/next/live/moves/sending/index.ts',
    'apps/customer/src/features/protocol/embedded-wallet/own-withdrawal.ts',
    'apps/customer/src/next/ui/glass/money.tsx',
    'apps/customer/src/next/ui/phone/room-money.tsx',
    'apps/customer/src/next/ui/glass/money-form.tsx',
  ],
  proof: [
    'apps/customer/src/next/live/money/index.test.ts',
    'apps/customer/src/next/live/money/ways.test.ts',
    'apps/customer/src/next/live/money/once.test.ts',
    'apps/customer/src/next/live/moves/sending/sending.test.ts',
    'apps/customer/src/features/protocol/embedded-wallet/own-withdrawal.test.ts',
    'apps/customer/tests/real-app/next-transfers-venue.pw.mjs',
  ],
} satisfies Feature;
