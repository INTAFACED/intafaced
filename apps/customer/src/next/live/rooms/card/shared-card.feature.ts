import type { Feature } from '../../../feature';

export default {
  name: 'Shared card',
  called: ['share a card', 'card for somebody else', 'family card', 'team card', 'card for two people'],
  for: 'Let somebody else pay from your wallet, up to your limit for a day.',
  never: [
    'Above the limit nothing is paid without the owner’s yes to that one payment. No answer is a no.',
    'Its holder learns nothing of the owner but the name.',
    'A refund goes to the owner, and only the owner and the shop read of it.',
    'Stop everything ends every shared card, also in a frozen account.',
  ],
  note: 'The owner’s word that ends it is signed when it is made, and kept.',
  reads: ['spendable', 'balance', 'account'],
  changes: ['rule', 'transfer'],
  rooms: ['my/card', 'my/till'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/card/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/card/phone.tsx' },
  code: [
    'apps/customer/src/next/live/rooms/card/more.ts#shareCard',
    'apps/customer/src/next/live/rooms/card/checkout.ts',
    'apps/customer/src/next/live/rooms/card/asks.ts',
    'apps/customer/src/next/live/rooms/card/stop.ts',
    'apps/customer/src/next/ui/rooms/card/share.tsx',
    'apps/customer/src/next/ui/rooms/card/asks.tsx',
    'services/svc-personal-pay/src/held-cards.ts',
    'services/svc-get-paid/src/wallet-card.ts',
    'services/svc-get-paid/src/views.ts#movedOf',
    'services/svc-money/src/promises.ts',
    'packages/personal-pay-vault/contracts/MoreCards.sol',
  ],
  proof: [
    'services/svc-personal-pay/test/shared-cards.test.ts',
    'services/svc-get-paid/test/shared-cards.test.ts',
    'apps/customer/src/next/ui/rooms/card/more.test.tsx',
    'apps/customer/src/next/live/rooms/card/stop.test.ts',
  ],
} satisfies Feature;
