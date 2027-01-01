import type { Feature } from '../../../feature';

export default {
  name: 'Your shop',
  called: ['open a shop', 'my shop', 'rupiah', 'QRIS', 'shop in Indonesia', 'merchant'],
  for: 'Open a shop in Indonesia, show one QRIS code for each sale and get rupiah.',
  rooms: ['my/shop'],
  never: [
    'Whoever sells for rupiah gets and reads only rupiah.',
    'A shop takes nothing before customers can read its name and town.',
    'A shop keeps its national number, whatever it is called later. A code that is out there still says what it said.',
    'A sale takes one payment.',
    'Money that isn’t real says so on every sale and receipt.',
  ],
  reads: ['account'],
  changes: [],
  on: { desktop: 'apps/customer/src/next/ui/rooms/shop/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/shop/phone.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/shop/shop.tsx',
    'apps/customer/src/next/live/rooms/shop/index.ts',
    'crates/svc-bank/src/automations/bank/till.rs',
    'packages/pretend-rails/src/tills.mjs',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/shop/shop.test.tsx',
    'crates/svc-bank/tests/till_db.rs',
    'packages/pretend-rails/src/tills.test.mjs',
  ],
} satisfies Feature;
