/**
 * Test files that decide whether to run using a connection they opened
 * themselves. `catch { return false }` — so `CI=true` and `REQUIRE_POSTGRES=1`
 * do nothing to them, and they skip on CI counted as passes.
 *
 * @type {{file: string, dependency: string, owner: string, why: string}[]}
 */
export const PRIVATE_PROBE = [
];

/**
 * Files whose skip guard DOES call a shared probe — so `skip-honesty-scan` is
 * satisfied — but whose probe does not write to the infra journal. They cannot
 * skip dishonestly, yet the verdict still cannot count them, so "COMPLETE" would
 * be a claim about suites nobody measured.
 *
 * @type {{file: string, probeSource: string, dependency: string, owner: string, why: string}[]}
 */
export const UNJOURNALLED = [
  'services/svc-protocol/src/accounts/create2-onchain.test.ts',
  'services/svc-protocol/src/amm/mint-swap-onchain.test.ts',
  'services/svc-protocol/src/amm/pool-factory-onchain.test.ts',
  'services/svc-protocol/src/chain/refusal-without-chain.test.ts',
  'services/svc-protocol/src/launch/token-factory-onchain.test.ts',
  'services/svc-protocol/src/router.live-chain.test.ts',
].map((file) => ({
  file,
  probeSource: 'services/svc-protocol/scripts/dev-chain.ts',
  dependency: 'evm-chain',
  owner: 'svc-protocol (agents; the human lock ended 2026-10-30)',
  why:
    "skips on `devChainReachable`, which is honest but silent: svc-protocol's copy does not call " +
    "recordInfraProbe, so the verdict cannot count this suite either way. svc-indexer's copy of the " +
    "same helper is journalled in this change; svc-protocol's is byte-identical work, left alone only " +
    'because the service was under a human lock, which ended 2026-10-30; journalling it is open agent work.',
}));

export const ALL_UNREPORTED = [...PRIVATE_PROBE, ...UNJOURNALLED];
