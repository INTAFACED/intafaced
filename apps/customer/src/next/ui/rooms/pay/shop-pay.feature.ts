import type { Feature } from '../../../feature';
export default {
  name: 'Pay a shop by QRIS',
  called: ['qris', 'scan to pay', 'pay a shop', 'rupiah'],
  for: 'Scan an Indonesian till’s code and pay from your own wallet, or from Spending. The shop gets rupiah.',
  never: [
    'The hold shows the whole price, any charge, our part and the rate. We take 2% at most, nothing on a trader’s first $300 a month.',
    'One bill is paid once, and ends as paid, unpaid or money back. From the wallet, the partner gets its dollars only after it paid the shop.',
    'A known name with another number is said before the hold, and to the shop.',
    'Every screen says: Simulated money. Not a real payment. Real shops are refused.',
  ],
  reads: ['spendable'],
  changes: ['spendable'],
  marks: ['ShopPay', 'shopCode', 'shop_payments'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/pay/shop-pay.tsx#ShopPay',
    'crates/svc-bank/src/automations/bank/shop.rs#at_shop',
    'crates/svc-bank/src/automations/bank/orders/wallet.rs#advance',
    'crates/svc-bank/src/automations/bank/ours.rs#of',
    'packages/pretend-rails/src/shops.mjs#readShopCode',
    'packages/rail-kit/src/scan.ts#readShop',
  ],
  proof: [
    'apps/customer/src/next/live/rooms/pay/bank.test.ts',
    'apps/customer/src/next/ui/rooms/pay/shop-pay.test.tsx',
    'crates/svc-bank/tests/shop_number_db.rs',
    'crates/svc-bank/tests/shop_payments_db.rs',
    'crates/svc-bank/tests/shop_price_db.rs',
    'crates/svc-bank/tests/shop_sure_ends_db.rs',
    'crates/svc-bank/tests/shop_wallet_db.rs',
    'packages/pretend-rails/src/shops.test.mjs',
  ],
} satisfies Feature;
