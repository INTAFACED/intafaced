import type { Feature } from '../../feature';

export default {
  name: 'Referral at the exchange',
  called: ['lower exchange fees', 'referral at the exchange', 'exchange referral'],
  for: 'Asks somebody once whether we may be named as the one who brought them, which lowers what the exchange takes from them.',
  never: [
    'Nobody is named without their own yes, and never by a trading key.',
    'The question says that we earn from it, and that it can’t be changed.',
    'Asked once: not before there is money to trade with, not when somebody is named already, not after a no.',
  ],
  note: 'The code belongs to an address that is no builder of ours, or our two incomes can’t be told apart.',
  reads: ['account', 'permission'],
  changes: [],
  on: {
    desktop: 'apps/customer/src/next/ui/glass/money.tsx#AskReferral',
    phone: 'apps/customer/src/next/ui/phone/room-money.tsx#AskReferral',
  },
  code: [
    'apps/customer/src/next/ui/rooms/referral.tsx#AskReferral',
    'apps/customer/src/next/live/access.ts#refer',
    'packages/venue-practice/src/fees.ts#tierOf',
    'services/svc-trade/src/venue/user-venue-door.ts#parseReferralCode',
  ],
  marks: ['set_referrer', 'referralCode'],
  proof: [
    'apps/customer/src/next/ui/rooms/referral.test.tsx',
    'packages/venue-practice/src/referral.test.ts',
    'services/svc-trade/src/venue/referral.money.test.ts',
  ],
} satisfies Feature;
