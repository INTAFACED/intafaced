import type { Feature } from '../../feature';

export default {
  name: 'Orders from the own wallet',
  called: ['dca', 'buy every week', 'onchain order', 'cow', 'limit order from the wallet', 'swap from wallet', 'lost wallet answer'],
  for: 'Trades coins straight from the person’s wallet: now, at a price, every week or as a stop.',
  never: [
    'The money stays in the wallet until it trades.',
    'Each signature is held against what was reviewed.',
    'After a lost answer the same order goes on; no new one is made.',
    'A yes after they went back orders nothing, unless it protects or ends.',
    'What traded stands in Activity once, also when the wallet isn’t connected for trading.',
  ],
  reads: ['balance', 'price', 'account'],
  changes: ['order', 'transfer', 'permission'],
  does: ['from-wallet:now', 'from-wallet:at price', 'from-wallet:repeat', 'from-wallet:stop'],
  on: { desktop: 'apps/customer/src/next/ui/from-wallet/glass.tsx', phone: 'apps/customer/src/next/ui/from-wallet/phone.tsx' },
  code: [
    'apps/customer/src/next/live/from-wallet/index.ts',
    'apps/customer/src/next/live/from-wallet/steps.ts',
    'apps/customer/src/next/plug/from-wallet.ts',
    'services/svc-onchain-desk/src',
    'packages/onchain-desk-contract/src/signed/check.ts',
  ],
  proof: [
    'apps/customer/src/next/live/from-wallet/from-wallet.test.ts',
    'services/svc-onchain-desk/test/e2e/flow.test.ts',
    'services/svc-onchain-desk/test/e2e/lost.test.ts',
  ],
} satisfies Feature;
