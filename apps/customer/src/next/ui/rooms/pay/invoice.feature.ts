import type { Feature } from '../../../feature';
export default {
  name: 'Pay a received invoice',
  called: ['pay invoice', 'invoice reader'],
  for: 'Check a bill against its original and send the exact bank amount now or on the due day.',
  never: [
    'The original stays on this device. Only the owner can confirm a transfer.',
    'A changed account needs another check. One verified name and invoice reference gets one transfer per payer.',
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
  ],
  proof: ['apps/customer/src/next/ui/rooms/pay/received-invoice.test.ts', 'crates/svc-bank/tests/bank_orders_db.rs'],
} satisfies Feature;
