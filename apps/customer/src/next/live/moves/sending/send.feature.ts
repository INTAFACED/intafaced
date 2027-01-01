import type { Feature } from '../../../feature';

export default {
  name: 'Send to an address',
  called: ['send usdc', 'qr code', 'send', 'send crypto', 'withdraw to an address', 'payout address'],
  for: 'Sends a coin from the wallet to an address on a network.',
  never: [
    'The network and the whole address are shown before the wallet signs exactly that.',
    'What was sent can’t be called back, so an unanswered one is never sent again.',
  ],
  reads: ['balance', 'account', 'price'],
  changes: ['transfer', 'balance'],
  does: ['money:send'],
  on: { desktop: 'apps/customer/src/next/ui/glass/money-form.tsx#SendForm', phone: 'apps/customer/src/next/ui/phone/forms.tsx#SendForm' },
  code: [
    'apps/customer/src/next/live/moves/sending/send.ts',
    'apps/customer/src/next/live/moves/sending/person.ts',
    'services/svc-protocol/src/address-book',
  ],
  proof: [
    'apps/customer/src/next/live/moves/sending/person.test.ts',
    'apps/customer/src/next/live/moves/sending/spending.test.ts',
    'apps/customer/tests/real-app/next-phone-send-venue.pw.mjs',
  ],
} satisfies Feature;
