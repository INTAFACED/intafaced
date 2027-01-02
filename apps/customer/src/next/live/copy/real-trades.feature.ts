import type { Feature } from '../../feature';

export default {
  name: 'Your real trades',
  called: ['my real trades', 'past trades of an address', 'import my trades', 'real results'],
  for: 'Paste the public address you trade with and read what made you money and what lost it, each figure opening its trades.',
  never: [
    'No key or signature is asked for, and nothing can be sent from it.',
    'Nothing of the person’s own account is shown in it, and it is never taken for that.',
    'The address stands in no link, log or public place.',
    'What stands in no trade is named beside the sums.',
  ],
  reads: ['result', 'price'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/RealTrades.tsx', phone: 'apps/customer/src/next/ui/phone/real.tsx' },
  code: [
    'apps/customer/src/next/ui/desk/parts/RealTrades.tsx#RealTrades',
    'apps/customer/src/next/ui/phone/real.tsx#Real',
    'apps/customer/src/next/base/use-real.ts#useReal',
    'apps/customer/src/next/base/real-said.ts#findingsOf',
    'apps/customer/src/next/live/copy/real-trades.ts#createRealTrades',
    'apps/customer/src/next/plug/real-trades.ts#RealTrades',
    'packages/venue-practice/src/real-trades.ts#RealTrades',
    'packages/venue-practice/src/before.ts#tripsOf',
    'packages/contracts/src/trade-account-trades-procedures.ts#ACCOUNT_LOOK_TRADES',
  ],
  marks: ['ACCOUNT_LOOK_TRADES'],
  proof: [
    'packages/venue-practice/src/real-trades.test.ts',
    'services/svc-trade/src/venue/account-look.test.ts',
    'apps/customer/src/next/base/real-said.test.ts',
    'apps/customer/src/next/live/copy/real-trades.test.ts',
  ],
} satisfies Feature;
