import type { Feature } from '../../feature';

export default {
  name: 'Back into a lost wallet',
  called: ['lost phone', 'recover my wallet', 'export key', 'second passkey', 'new phone', 'wallet recovery', 'back up the wallet'],
  for: 'Gets somebody back into the wallet we made with them after they lost the phone that opens it.',
  never: [
    'Nobody at INTAFACED can open a wallet, and its key reaches no server of ours.',
    'An email alone opens nothing quietly: every device is told, a wait follows, and each of them can stop it.',
    'It says whether the wallet outlives this device, and says so when it doesn’t know.',
  ],
  reads: ['account'],
  changes: ['account'],
  does: ['person:get back into the wallet'],
  on: { desktop: 'apps/customer/src/next/ui/wallet/ways.tsx', phone: 'apps/customer/src/next/ui/wallet/ways.tsx' },
  code: [
    'apps/customer/src/next/live/you/wallets.ts',
    'apps/customer/src/features/protocol/embedded-wallet/owner-ways.ts',
    'services/svc-identity/src/embedded-wallet/way-back.ts',
    'services/svc-protocol/src/embedded-wallet',
    'apps/customer/src/next/ui/wallet/need.ts',
  ],
  proof: [
    'apps/customer/src/features/protocol/embedded-wallet/owner-ways.test.ts',
    'services/svc-identity/src/embedded-wallet/way-back.pg.test.ts',
    'apps/customer/tests/real-app/next-wallet-lost-venue.pw.mjs',
  ],
} satisfies Feature;
