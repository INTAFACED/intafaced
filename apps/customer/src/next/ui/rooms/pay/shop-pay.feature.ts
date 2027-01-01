import type { Feature } from '../../../feature';
export default {
  name: 'Pay a shop by QRIS',
  called: ['qris', 'scan to pay', 'pay a shop', 'rupiah'],
  for: 'Scan an Indonesian till’s code and pay from dollars. The shop gets rupiah.',
  never: [
    'Price, rate and rounding stand there before the hold. One bill is paid once. Without an answer nobody is offered a second payment.',
    'Each payment ends as paid, not paid or money back. A lost answer is looked up under the same number, also after midnight and after a restart.',
    'Two payments without an answer within a minute stop new ones for everybody, and phones say so before anybody scans.',
    'Every screen of it says SIMULATED MONEY, NOT A REAL PAYMENT. A code of a real shop is refused before a hold.',
  ],
  note: 'The partner that pays is asked only in the bank service’s `wire.rs`. The shop’s side reads rupiah and nothing else.',
  reads: ['spendable'],
  changes: ['spendable'],
  marks: ['ShopPay', 'shopCode', 'shop_payments'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx#ShopPay',
    'crates/svc-bank/src/automations/bank/shop.rs#at_shop',
    'packages/pretend-rails/src/shops.mjs#readShopCode',
    'packages/rail-kit/src/scan.ts#readShop',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/pay/shop-pay.test.tsx',
    'crates/svc-bank/tests/shop_payments_db.rs',
    'crates/svc-bank/tests/shop_sure_ends_db.rs',
    'packages/pretend-rails/src/shops.test.mjs',
  ],
} satisfies Feature;
