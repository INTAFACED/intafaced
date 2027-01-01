import type { Feature } from '../../../feature';

export default {
  name: 'Take a payment',
  called: ['shop till', 'counter', 'take a payment', 'shop receipt', 'pay a supplier', 'supplier invoice'],
  for: 'Show one price, give both the same receipt, keep the dollars and pay suppliers.',
  rooms: ['my/till'],
  never: [
    'The customer confirms the exact shop and price before paying.',
    'A sale takes one payment. The receipt stays private to the two people.',
    'Show a refund as returned only when it has reached the buyer.',
    'What the shop has and paid opens only on a press, without private payments.',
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
    'apps/customer/src/next/ui/rooms/till/dollars.tsx#Dollars',
    'apps/customer/src/next/ui/rooms/pay/flowing.tsx#Flowing',
    'apps/customer/src/next/ui/pay/form.ts#paidFor',
  ],
  proof: [
    'crates/svc-bank/tests/card_moves_db.rs',
    'apps/customer/src/next/live/rooms/card/sale.test.ts',
    'apps/customer/src/next/ui/rooms/till/till.test.tsx',
    'apps/customer/src/next/ui/rooms/till/dollars.test.tsx',
    'services/svc-get-paid/test/till.test.ts',
  ],
} satisfies Feature;
