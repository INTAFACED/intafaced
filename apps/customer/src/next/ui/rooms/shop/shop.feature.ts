import type { Feature } from '../../../feature';

export default {
  name: 'Your shop',
  called: ['open a shop', 'my shop', 'rupiah', 'QRIS', 'shop in Indonesia', 'merchant', 'cashier', 'staff', 'PIN', 'split bill'],
  for: 'Open a shop in Indonesia, show a QRIS code for each sale, alone or with cashiers, and get rupiah.',
  rooms: ['my/shop'],
  never: [
    'A shop gets and reads only rupiah.',
    'It takes nothing before customers can read its name and town.',
    'It keeps its national number under any name.',
    'A sale takes one payment.',
    'A cashier works from their own account and reads only their own sales.',
    'A removed cashier is out at once.',
    'The parts of a bill are never more than the bill.',
    'Simulated money says so on every sale.',
  ],
  reads: ['account'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/shop/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/shop/phone.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/shop/shop.tsx',
    'apps/customer/src/next/ui/rooms/shop/split.tsx',
    'apps/customer/src/next/ui/rooms/shop/staff.tsx',
    'apps/customer/src/next/live/rooms/shop/index.ts',
    'crates/svc-bank/src/automations/bank/till.rs',
    'crates/svc-bank/src/automations/bank/staff.rs',
    'packages/pretend-rails/src/tills.mjs',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/shop/shop.test.tsx',
    'crates/svc-bank/tests/till_db.rs',
    'packages/pretend-rails/src/tills.test.mjs',
  ],
} satisfies Feature;
