import type { Feature } from '../../../feature';

export default {
  name: 'Payday',
  called: ['pay myself', 'salary', 'weekly payout', 'allowance', 'set aside a bill'],
  for: 'Pays the person a steady amount out of what their trading made.',
  never: [
    'Only a confirmed payday pays for settled purchases, oldest dollars first. A shared picture never carries a name or balance.',
    'It takes only what can safely leave trading, and never closes a trade for it.',
    'A payout or bill happens once, also after a lost answer.',
    '“Waiting” and “no money” are different answers.',
  ],
  reads: ['spendable', 'result', 'balance', 'position'],
  changes: ['transfer', 'rule', 'spendable'],
  code: [
    'apps/customer/src/next/ui/rooms/payday/paid-for.ts#paidFor',
    'apps/customer/src/next/ui/rooms/payday/win-receipt.tsx',
    'apps/customer/src/next/ui/rooms/payday/win-picture.ts',
    'apps/customer/src/next/ui/rooms/payday/bill-account.tsx#BillAccount',
    'apps/customer/src/next/ui/rooms/payday/named-bill.ts#prepareBill',
    'crates/svc-bank/src/automations/bank/mod.rs#schedule',
    'apps/customer/src/next/live/rooms/payday/index.ts',
    'apps/customer/src/next/live/rooms/payday/plan.ts',
    'apps/customer/src/next/ui/rooms/payday/index.tsx',
    'apps/customer/src/next/plug/payday.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/payday/paid-for.test.ts',
    'apps/customer/src/next/ui/rooms/payday/named-bill.test.ts',
    'crates/svc-bank/tests/bank_orders_db.rs',
    'apps/customer/src/next/live/rooms/payday/index.test.ts',
    'apps/customer/src/next/live/rooms/payday/plan.test.ts',
    'apps/customer/src/next/ui/rooms/payday/index.test.tsx',
  ],
} satisfies Feature;
