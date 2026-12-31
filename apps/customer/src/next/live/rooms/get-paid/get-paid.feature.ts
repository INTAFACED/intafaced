import type { Feature } from '../../../feature';

export default {
  name: 'Get paid',
  called: ['subscription', 'monthly payment', 'invoice', 'payment request', 'checkout', 'membership', 'paid group', 'sell access', 'sell'],
  for: 'Asks for money with a link: once, by an invoice, or every month for a place in a group.',
  never: [
    'The payer signs exactly the amounts and days they read.',
    'The money goes straight from payer to seller, never through us.',
    'What falls due while an account is frozen is never paid by itself later.',
    'A payment is known before it is signed, so it can’t be made twice.',
  ],
  rooms: ['my/get-paid'],
  reads: ['account', 'transfer'],
  changes: ['transfer', 'message'],
  code: [
    'apps/customer/src/next/live/rooms/get-paid/index.ts',
    'apps/customer/src/next/plug/rooms/get-paid.ts',
    'apps/customer/src/next/ui/rooms/get-paid',
    'apps/customer/src/next/get-paid',
    'services/svc-get-paid/src',
    'packages/get-paid-contract/src',
  ],
  proof: [
    'apps/customer/src/next/get-paid/sell-said.test.ts',
    'apps/customer/src/next/get-paid/sell-lines.test.ts',
    'apps/customer/src/next/ui/rooms/get-paid/sell.test.tsx',
    'apps/customer/src/next/live/rooms/get-paid/index.test.ts',
    'services/svc-get-paid/test/selling.test.ts',
    'services/svc-get-paid/test/members.test.ts',
    'services/svc-get-paid/test/discord.test.ts',
    'services/svc-get-paid/test/promises.test.ts',
    'services/svc-get-paid/test/beside.test.ts',
    'services/svc-get-paid/test/freeze.test.ts',
    'services/svc-get-paid/test/free.test.ts',
    'services/svc-get-paid/test/address.test.ts',
    'services/svc-get-paid/test/trading.test.ts',
  ],
} satisfies Feature;
