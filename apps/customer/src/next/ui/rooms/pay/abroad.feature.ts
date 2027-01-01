import type { Feature } from '../../../feature';
export default {
  name: 'Pay a shop abroad',
  called: ['paynow', 'promptpay', 'duitnow', 'pix', 'upi', 'scan abroad'],
  for: 'Scan a till’s code in Singapore, Thailand, Malaysia, Brazil or India and pay from the wallet. The shop gets its own money.',
  never: [
    'The hold shows the whole price, our part and the rate. 2% at most.',
    'The browser works every figure out again before the wallet signs.',
    'One bill is paid once. Not paid: the dollars come back.',
    'No rate that is old, disputed or jumped.',
    'Only simulated shops, and every screen says so.',
  ],
  reads: ['spendable'],
  changes: ['spendable'],
  marks: ['AbroadReceipt', 'abroad_payments', 'ABROAD_PAY'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/pay/abroad.tsx', phone: 'apps/customer/src/next/ui/rooms/pay/abroad.tsx' },
  code: [
    'apps/customer/src/next/ui/rooms/pay/abroad.tsx#Abroad',
    'apps/customer/src/next/live/pay/spend.ts#createSpends',
    'packages/rail-kit/src/abroad.ts#priceAbroad',
    'packages/rail-kit/src/rates.ts#judgeRate',
    'services/svc-personal-pay/src/abroad/index.ts#ShopsAbroad',
  ],
  proof: [
    'apps/customer/src/next/live/pay/spend.test.ts',
    'apps/customer/src/next/ui/rooms/pay/abroad.test.tsx',
    'packages/rail-kit/src/abroad.test.ts',
    'services/svc-personal-pay/test/abroad.test.ts',
  ],
} satisfies Feature;
