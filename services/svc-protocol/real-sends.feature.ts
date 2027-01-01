export default {
  name: 'Sending on real networks',
  called: ['send on mainnet', 'real network', 'wallet on ethereum'],
  for: 'Lets a wallet we made send real dollars, as far as a release signed by both founders goes.',
  never: [
    'Nothing leaves it on a real network without the lock on real money, which counts a payment before it goes and also when its answer got lost.',
    'What a real network says counts only when two independent nodes say it, and is final only when the network calls it that.',
    'What only takes something away never asks the lock.',
  ],
  note: 'For now only Circle’s dollar to one address: of anything else nobody knows the worth.',
  reads: ['balance'],
  changes: ['transfer', 'balance'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: [
    'services/svc-protocol/src/embedded-wallet/real-sends.ts',
    'services/svc-protocol/src/embedded-wallet/two-nodes.ts',
    'services/svc-protocol/src/embedded-wallet/node-read.ts',
    'services/svc-protocol/src/embedded-wallet/node-send.ts',
    'services/svc-protocol/src/embedded-wallet/may-sign.ts',
    'packages/contracts/src/in-a-block.ts',
  ],
  marks: ['PROTOCOL_WALLET_NODE_URLS', 'real_money_taken'],
  proof: [
    'services/svc-protocol/src/embedded-wallet/real-networks.pg.test.ts',
    'apps/customer/src/features/protocol/embedded-wallet/what-became.test.ts',
  ],
};
