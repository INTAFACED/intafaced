import type { Feature } from '../../../feature';

export default {
  name: 'Your shop',
  called: ['open a shop', 'my shop', 'rupiah', 'QRIS', 'shop in Indonesia', 'merchant', 'cashier', 'staff', 'PIN', 'split bill'],
  for: 'Open a shop in Indonesia, show a QRIS code for each sale, alone or with cashiers, and get rupiah.',
  rooms: ['my/shop'],
  never: [
    'A shop gets and reads only rupiah.',
    'It has a name and town before it sells.',
    'It keeps its national number.',
    'A sale takes one payment.',
    'A cashier reads only their own sales, from their own account.',
    'Removed cashiers are out at once.',
    'A bill’s parts are never more than the bill.',
    'Simulated money says so on every code and receipt.',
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
