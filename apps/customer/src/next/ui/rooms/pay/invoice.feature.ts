import type { Feature } from '../../../feature';
export default {
  name: 'Pay a received invoice',
  called: ['pay invoice', 'invoice reader'],
  for: 'Check a bill against its original and pay the exact amount now, from the own wallet or Spending, or on the due day from Spending.',
  never: [
    'The original stays on this device. Only the owner can confirm a transfer.',
    'A changed account needs another check. One verified name and invoice reference gets one transfer per payer.',
    'From the wallet: one signature for this name, account, reference and sum. "Arrived" only once the bank said so; otherwise the dollars go back.',
    'While the bank is silent, every bill under way stays on the page with its amount, its last answer and "Don’t pay it again".',
  ],
  reads: ['spendable'],
  changes: ['spendable'],
  marks: ['checkInvoice', 'previousInvoice'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/invoice.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/invoice.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/pay/parts.tsx#Ways',
    'apps/customer/src/next/ui/rooms/pay/invoice.tsx#Invoice',
    'apps/customer/src/next/ui/rooms/pay/received-invoice.ts#checkInvoice',
    'crates/svc-bank/src/automations/bank/mod.rs#schedule',
    'crates/svc-bank/src/automations/bank/orders/bill.rs#write_down',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/pay/received-invoice.test.ts',
    'apps/customer/src/next/ui/rooms/pay/invoice-wallet.test.tsx',
    'apps/customer/src/next/ui/rooms/pay/invoice-silent.test.tsx',
    'crates/svc-bank/tests/bank_orders_db.rs',
    'crates/svc-bank/tests/shop_wallet_db.rs',
  ],
} satisfies Feature;
