import type { Feature } from '../../feature';

export default {
  name: 'Your real trades',
  called: ['my real trades', 'past trades of an address', 'import my trades', 'real results'],
  for: 'Paste the public address you already trade with and read what really made you money and what lost it, each figure opening its trades.',
  never: [
    'No key or signature is asked for, and nothing can be sent from this window.',
    'It never shows anything of the person’s own account, and is never taken for it.',
    'The address stays with that person: in no link, log or public place.',
    'Every sum is that of the exchange’s fills. What stands in no trade is named beside it.',
  ],
  note: 'The window has an engine of its own (realDesk), with nothing in it but these trades. The sums are those of Trade results.',
  reads: ['result', 'price'],
  changes: [],
  code: [
    'apps/customer/src/next/ui/desk/parts/RealTrades.tsx#RealTrades',
    'apps/customer/src/next/base/real-said.ts#findingsOf',
    'apps/customer/src/next/live/copy/real-trades.ts#createRealTrades',
    'apps/customer/src/next/plug/real-trades.ts#RealTrades',
    'packages/venue-practice/src/real-trades.ts#RealTrades',
    'packages/venue-practice/src/before.ts#tripsOf',
    'packages/contracts/src/trade-account-copy-procedures.ts#ACCOUNT_LOOK_TRADES',
  ],
  marks: ['ACCOUNT_LOOK_TRADES'],
  proof: [
    'packages/venue-practice/src/real-trades.test.ts',
    'services/svc-trade/src/venue/account-look.test.ts',
    'apps/customer/src/next/base/real-said.test.ts',
    'apps/customer/src/next/live/copy/real-trades.test.ts',
  ],
} satisfies Feature;
