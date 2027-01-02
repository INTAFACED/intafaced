import type { Feature } from '../../../feature';

export default {
  name: 'Fees',
  called: ['all fees', 'fee page', 'fee schedule', 'what does it cost', 'maker', 'taker'],
  for: 'Every fee a person or a leader can pay, on one page.',
  never: [
    'No fee is written into the page: each is read from whoever takes it, and one that can’t be read is said, never zero.',
    'The exchange’s part and INTAFACED’s part stand apart.',
  ],
  note: 'A price the owner sets changes here by its setting alone.',
  reads: ['account', 'setup'],
  rooms: ['my/fees'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/fees/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/fees/phone.tsx' },
  code: [
    'apps/customer/src/next/live/rooms/fees/index.ts',
    'apps/customer/src/next/live/money/rooms.ts',
    'apps/customer/src/next/live/our-fee.ts',
    'apps/customer/src/next/ui/glass/cost-rows.ts',
    'services/svc-trade/src/partner-desk/groups.ts',
  ],
  proof: ['apps/customer/src/next/ui/rooms/fees/fees.test.tsx', 'services/svc-trade/src/partner-desk/groups.test.ts'],
} satisfies Feature;
