import type { Feature } from '../../../feature';

export default {
  name: 'Send to an address',
  called: ['send usdc', 'qr code', 'send', 'send crypto', 'withdraw to an address', 'payout address'],
  for: 'Sends a coin from the wallet to an address on a network.',
  never: [
    'The network, the amount and the whole address are shown before the wallet signs exactly that.',
    'What was sent can’t be called back, so an unanswered one is never sent again.',
    'What the network took is told only from its receipt. Until then the fee is “at most”.',
    'A made wallet signs no fee above its review’s.',
    'It is called arrived only once the network can’t take its block back.',
    'A raised fee keeps the number: one payment goes through.',
  ],
  reads: ['balance', 'account', 'price'],
  changes: ['transfer', 'balance'],
  does: ['money:send'],
  on: { desktop: 'apps/customer/src/next/ui/glass/money-form.tsx#SendForm', phone: 'apps/customer/src/next/ui/phone/forms.tsx#SendForm' },
  code: [
    'apps/customer/src/next/live/moves/sending/send.ts',
    'apps/customer/src/next/live/moves/sending/person.ts',
    'apps/customer/src/next/live/moves/sending/raise.ts',
    'apps/customer/src/next/live/moves/listed.ts',
    'apps/customer/src/features/protocol/embedded-wallet/own-withdrawal.ts',
    'services/svc-protocol/src/address-book',
  ],
  proof: [
    'apps/customer/src/next/live/moves/sending/raise.test.ts',
    'apps/customer/src/features/protocol/embedded-wallet/owner-transaction.test.ts',
    'apps/customer/src/next/live/moves/listed.test.ts',
    'apps/customer/src/next/live/moves/sending/person.test.ts',
    'apps/customer/src/next/live/moves/sending/spending.test.ts',
    'apps/customer/src/features/protocol/embedded-wallet/own-withdrawal.test.ts',
    'apps/customer/tests/real-app/next-phone-send-venue.pw.mjs',
  ],
} satisfies Feature;
