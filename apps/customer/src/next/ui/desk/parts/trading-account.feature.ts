import type { Feature } from '../../../feature';

export default {
  name: 'Trading account',
  called: ['equity', 'free margin', 'buying power', 'account panel'],
  for: 'Shows what trading holds, what is free and how the day went.',
  never: ['A remembered balance never says what is free now.'],
  reads: ['balance', 'position', 'result'],
  panels: ['account'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/Equity.tsx', phone: 'apps/customer/src/next/ui/phone/room-money.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/parts/Markets.tsx',
    'apps/customer/src/next/ui/desk/parts/Equity.tsx',
    'apps/customer/src/next/live/account.ts#summary',
  ],
  proof: ['apps/customer/src/next/ui/desk/parts/wallet.test.tsx'],
} satisfies Feature;
