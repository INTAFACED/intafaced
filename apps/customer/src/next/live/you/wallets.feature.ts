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
    'A chosen wallet that is closed never leaves the balance loading: it is named there, with both ways on.',
    'A wallet is given only the networks on our own list, and a late answer of another wallet changes nothing.',
  ],
  reads: ['account'],
  changes: ['account', 'permission', 'balance'],
  does: ['person:make a wallet', 'person:connect a wallet', 'person:back up the wallet'],
  on: { desktop: 'apps/customer/src/next/ui/wallet/index.tsx', phone: 'apps/customer/src/next/ui/wallet/index.tsx' },
  code: [
    'apps/customer/src/next/live/you/wallets.ts',
    'apps/customer/src/next/live/door/own-wallet.ts',
    'apps/customer/src/next/live/wallet-shut.ts',
    'apps/customer/src/features/protocol/wallet/connection.ts',
    'services/svc-protocol/src/embedded-wallet',
    'apps/customer/src/next/ui/wallet/index.tsx',
  ],
  proof: [
    'apps/customer/src/next/live/you/wallets.test.ts',
    'apps/customer/src/next/live/wallet.test.ts',
    'apps/customer/src/features/protocol/wallet/connection.test.ts',
    'apps/customer/src/next/ui/glass/another-account.test.tsx',
    'apps/customer/tests/real-app/next-backup.pw.mjs',
  ],
} satisfies Feature;
