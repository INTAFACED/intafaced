import type { Feature } from '../../../feature';

export default {
  name: 'Take a payment',
  called: ['shop till', 'counter', 'take a payment', 'shop receipt', 'rupiah', 'QRIS'],
  for: 'Show one price, let the buyer check it in Pay and give both people the same receipt.',
  rooms: ['my/till'],
  never: [
    'The customer confirms the exact shop and price before paying.',
    'A sale takes one payment. The receipt stays private to the two people.',
    'Show a refund as returned only when it has reached the buyer.',
    'Whoever sells for rupiah gets and reads only rupiah.',
    'Money that isn’t real says so on every sale and receipt.',
  ],
  reads: ['account', 'transfer', 'spendable'],
  changes: ['transfer'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/till/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/till/phone.tsx' },
  code: [
    'crates/svc-bank/src/cards/network/sale.rs',
    'apps/customer/src/next/live/rooms/card/sale.ts',
    'apps/customer/src/next/ui/rooms/till/counter.tsx#Counter',
    'apps/customer/src/next/ui/rooms/till/sale.tsx#Buyer',
    'apps/customer/src/next/ui/rooms/till/sale.tsx#Seller',
    'apps/customer/src/next/ui/rooms/pay/parts.tsx#useSale',
    'apps/customer/src/next/ui/rooms/till/rupiah.tsx',
    'apps/customer/src/next/live/rooms/pay/rupiah-till.ts',
    'crates/svc-bank/src/automations/bank/till.rs',
    'packages/pretend-rails/src/tills.mjs',
  ],
  proof: [
    'crates/svc-bank/tests/card_moves_db.rs',
    'apps/customer/src/next/live/rooms/card/sale.test.ts',
    'apps/customer/src/next/ui/rooms/till/till.test.tsx',
    'services/svc-get-paid/test/till.test.ts',
    'apps/customer/src/next/ui/rooms/till/rupiah.test.tsx',
    'crates/svc-bank/tests/till_db.rs',
    'packages/pretend-rails/src/tills.test.mjs',
  ],
} satisfies Feature;
