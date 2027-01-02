import type { Feature } from '../../../feature';

export default {
  name: 'History and funding paid',
  called: ['fills', 'past orders', 'closed trades', 'funding paid', 'funding payments'],
  for: 'Lists every fill, past order, closed trade and funding payment, and plays a trade again on its chart.',
  never: [
    'A fee that isn’t known stays unknown.',
    'Funding that was taken and has no amount yet is pending, never “no payments”.',
    'Paid and received funding keep their signs. A rate is no payment.',
  ],
  reads: ['result', 'price'],
  changes: ['selection'],
  panels: ['history', 'funding'],
  on: { desktop: 'apps/customer/src/next/ui/desk/parts/History.tsx', phone: 'apps/customer/src/next/ui/phone/room-activity.tsx' },
  code: ['apps/customer/src/next/ui/desk/parts/History.tsx', 'apps/customer/src/next/live/account.ts#funding'],
  proof: ['apps/customer/src/next/ui/desk/parts/history.test.tsx', 'apps/customer/tests/real-app/next-funding-venue.pw.mjs'],
} satisfies Feature;
