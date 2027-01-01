import type { Feature } from '../../feature';

export default {
  name: 'Wallets',
  called: [
    'own wallet',
    'metamask',
    'connect a wallet',
    'seed phrase',
    'private key',
    'back up the wallet',
    'wallet card',
    'connected wallet',
    'which wallet',
    'disconnect',
  ],
  for: 'Makes a wallet with the person or connects their own, and backs it up.',
  never: [
    'We never hold its key.',
    'The key is shown once, only on the page that asked.',
    'Changing the wallet changes whose trades are shown and who signs.',
  ],
  reads: ['account'],
  changes: ['account', 'permission', 'balance'],
  does: ['person:make a wallet', 'person:connect a wallet', 'person:back up the wallet'],
  on: { desktop: 'apps/customer/src/next/ui/wallet/index.tsx', phone: 'apps/customer/src/next/ui/wallet/index.tsx' },
  code: [
    'apps/customer/src/next/live/you/wallets.ts',
    'apps/customer/src/next/live/door/own-wallet.ts',
    'services/svc-protocol/src/embedded-wallet',
    'apps/customer/src/next/ui/wallet/index.tsx',
  ],
  proof: [
    'apps/customer/src/next/live/you/wallets.test.ts',
    'apps/customer/src/next/ui/glass/another-account.test.tsx',
    'apps/customer/tests/real-app/next-backup.pw.mjs',
  ],
} satisfies Feature;
