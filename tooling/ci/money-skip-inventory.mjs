export const MONEY_PATH_ROOTS = [
  'services/svc-trade',
  'services/svc-pay',
  'services/svc-p2p',
  'services/svc-token',
  'services/svc-market',
  'services/svc-ws',
  'packages/ledger-client',
];

/**
 * @type {{file: string, kind: 'infra-journalled' | 'private-probe' | 'pending' | 'opaque', why: string}[]}
 */
export const MONEY_SKIP_REGISTER = [
  {
    file: 'services/svc-pay/src/rails/evm-chain.live.test.ts',
    kind: 'infra-journalled',
    why:
      'on-chain payment rail journals via recordInfraProbe; skips locally without anvil. ' +
      'REQUIRE_PAY_EVM=1 hard-fails. CI pay-bank shard has no anvil and does not set that gate. ' +
      'LIFTS WHEN: CI runs a chain for pay (or sets REQUIRE_PAY_EVM on a job that has one). Until then the skip stays listed.',
  },

  {
    file: 'services/svc-pay/src/receiving-wallet/own-wallet-acceptance.db.test.ts',
    kind: 'infra-journalled',
    why:
      'one case, the own-wallet capture over the watch-only chain on a real node (#12769), journals via recordInfraProbe and ' +
      'skips without anvil; REQUIRE_PAY_EVM=1 hard-fails. Every other case in the file runs on MemoryChain. ' +
      'LIFTS WHEN: CI runs a chain for pay (or sets REQUIRE_PAY_EVM on a job that has one), as for evm-chain.live.test.ts.',
  },
];
