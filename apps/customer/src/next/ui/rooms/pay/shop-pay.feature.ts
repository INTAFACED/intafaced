import type { Feature } from '../../../feature';
export default {
  name: 'Pay a shop by QRIS',
  called: ['qris', 'scan to pay', 'pay a shop', 'rupiah'],
  for: 'Scan an Indonesian till’s code and pay from dollars. The shop gets rupiah.',
  never: [
    'Price, rate and rounding stand there before the hold. One bill is paid once.',
    'Each payment ends as paid, not paid or money back. Told to pay another way, they get it back.',
    'Two payments without an answer stop new ones, and Pay says so before a scan.',
    'A known name with another number is said before the hold, and the shop hears of it.',
    'Every screen says SIMULATED MONEY, NOT A REAL PAYMENT. A real shop’s code is refused before a hold.',
  ],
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
    'crates/svc-bank/tests/shop_number_db.rs',
    'crates/svc-bank/tests/shop_payments_db.rs',
    'crates/svc-bank/tests/shop_sure_ends_db.rs',
    'packages/pretend-rails/src/shops.test.mjs',
  ],
} satisfies Feature;
