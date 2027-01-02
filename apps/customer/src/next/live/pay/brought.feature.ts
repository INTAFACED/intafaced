import type { Feature } from '../../feature';

export default {
  name: 'Pay from a wallet you brought',
  called: ['pay from MetaMask', 'pay from my own wallet', 'external wallet'],
  for: 'Pays a person, a shop or a bill straight from MetaMask or another wallet.',
  never: [
    'One form makes one payment, signed by one wallet.',
    'What an ended connection signed never goes.',
    'A late yes never pays twice, or after they went back.',
    'The limit, a freeze and our pause count for the person, over all their wallets.',
    'What was signed and not sent counts in the limit until the network can’t take it any more, and the page says until when.',
    'A wallet that is a contract is refused before anybody types.',
  ],
  note: 'Repeats, links and savings stay with the wallet we made.',
  reads: ['spendable', 'account'],
  changes: ['transfer', 'balance'],
  rooms: ['my/pay'],
  does: ['pay:pay', 'pay:answer'],
  on: { desktop: 'apps/customer/src/next/ui/pay/glass.tsx', phone: 'apps/customer/src/next/ui/pay/phone.tsx' },
  code: [
    'apps/customer/src/next/live/pay/index.ts',
    'apps/customer/src/next/live/pay/spend.ts',
    'apps/customer/src/next/live/pay/asked.ts',
    'apps/customer/src/next/base/brought.ts',
    'apps/customer/src/next/base/unsent.ts',
    'apps/customer/src/next/ui/pay/wallet-asks.tsx',
    'services/svc-personal-pay/src/people.ts',
    'services/svc-protocol/src/keeper/wallet-stands.ts',
  ],
  proof: [
    'apps/customer/src/next/live/pay/brought.test.ts',
    'apps/customer/src/next/live/pay/spend.test.ts',
    'apps/customer/src/features/protocol/wallet/told.test.ts',
    'services/svc-personal-pay/test/brought.test.ts',
    'services/svc-protocol/src/keeper/wallet-stands.test.ts',
  ],
} satisfies Feature;
